package bd.mediwish.closure;

import bd.mediwish.auth.ClosedAccountCredentials;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 47 U-B3 (completion half): the order and idempotence of one completion, over mocked collaborators. Lock the
 * {@code users} row, count, decide with {@link ClosureCompletionRules}, and only for {@code COMPLETE} run the removal,
 * the credential retirement and the final {@code users} update, with the time truncated to microseconds. Every other
 * outcome writes nothing.
 */
class AccountClosureCompletionTest {
    /** Nanosecond precision, as the system clock can give; PostgreSQL keeps microseconds. */
    private static final Instant NOW = Instant.parse("2026-12-20T08:10:02.123456789Z");
    private static final Instant MICROS = Instant.parse("2026-12-20T08:10:02.123456Z");
    private static final Instant REQUESTED = Instant.parse("2026-12-19T07:00:00.000001Z");

    private final UserRepository users = mock(UserRepository.class);
    private final OpenOrderWork openWork = mock(OpenOrderWork.class);
    private final ClosureDataRemoval removal = mock(ClosureDataRemoval.class);
    private final ClosedAccountCredentials credentials = mock(ClosedAccountCredentials.class);
    private AccountClosureCompletion completion;
    private User user;

    @BeforeEach
    void setUp() {
        completion = new AccountClosureCompletion(users, openWork, removal, credentials,
                Clock.fixed(NOW, ZoneOffset.UTC));
        user = closing();
        when(users.findByIdForUpdate(user.id())).thenReturn(Optional.of(user));
        when(openWork.count(user.id())).thenReturn(0);
    }

    private static User closing() {
        var user = new User("closing_1", "01700000000", "closing@example.test", "encoded");
        user.requestClosure(REQUESTED);
        return user;
    }

    private void verifyNothingWritten() {
        verifyNoInteractions(removal, credentials);
    }

    @Test
    void aWaitlessClosingCustomerCompletesInTheFixedStepOrderWithTheMicrosecondTime() {
        when(credentials.hadStaffRole(user.id())).thenReturn(false);

        assertThat(completion.complete(user.id())).isEqualTo(ClosureOutcome.COMPLETE);

        InOrder order = inOrder(users, openWork, removal, credentials);
        order.verify(users).findByIdForUpdate(user.id());
        order.verify(openWork).count(user.id());
        order.verify(removal).deleteFor(user.id());
        order.verify(credentials).retire(user.id());
        order.verify(credentials).hadStaffRole(user.id());
        verifyNoMoreInteractions(removal, credentials);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.closedAt()).isEqualTo(MICROS);
        assertThat(user.closureRequestedAt()).isEqualTo(REQUESTED);
        assertThat(user.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);
        assertThat(user.username()).isEqualTo("closed:" + user.id().toString().replace("-", ""));
        assertThat(user.mobile()).isNull();
        assertThat(user.email()).isNull();
    }

    @Test
    void theStaffRoleHistoryIsReadOnceAndKeepsTheUsername() {
        when(credentials.hadStaffRole(user.id())).thenReturn(true);

        assertThat(completion.complete(user.id())).isEqualTo(ClosureOutcome.COMPLETE);

        verify(credentials, times(1)).hadStaffRole(user.id());
        assertThat(user.username()).isEqualTo("closing_1");
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
        assertThat(user.mobile()).isNull();
    }

    @Test
    void theLockedEntryCompletesTheGivenUserWithoutALockOrACountAndKeepsTheGivenTime() {
        when(credentials.hadStaffRole(user.id())).thenReturn(false);

        completion.completeLocked(user, MICROS);

        verify(users, never()).findByIdForUpdate(any());
        verify(openWork, never()).count(any());
        InOrder order = inOrder(removal, credentials);
        order.verify(removal).deleteFor(user.id());
        order.verify(credentials).retire(user.id());
        order.verify(credentials).hadStaffRole(user.id());
        assertThat(user.closedAt()).isEqualTo(MICROS);
    }

    @Test
    void theLockedEntryTruncatesATimeThatStillCarriesNanoseconds() {
        when(credentials.hadStaffRole(user.id())).thenReturn(false);

        completion.completeLocked(user, NOW);

        assertThat(user.closedAt()).isEqualTo(MICROS);
    }

    @Test
    void aMissingUserIsNotFoundAndNothingIsCountedOrWritten() {
        UUID unknown = UUID.randomUUID();
        when(users.findByIdForUpdate(unknown)).thenReturn(Optional.empty());

        assertThat(completion.complete(unknown)).isEqualTo(ClosureOutcome.NOT_FOUND);

        verifyNoInteractions(openWork, removal, credentials);
    }

    @Test
    void anActiveAccountIsNotRequestedAndNothingIsWritten() {
        var active = new User("active_1", "01700000001", null, "encoded");
        when(users.findByIdForUpdate(active.id())).thenReturn(Optional.of(active));

        assertThat(completion.complete(active.id())).isEqualTo(ClosureOutcome.NOT_REQUESTED);

        verifyNothingWritten();
        assertThat(active.accountState()).isEqualTo(AccountState.ACTIVE);
        assertThat(active.closedAt()).isNull();
    }

    @Test
    void anOpenItemMakesTheAccountWaitAndWritesNothing() {
        when(openWork.count(user.id())).thenReturn(1);

        assertThat(completion.complete(user.id())).isEqualTo(ClosureOutcome.WAITING);

        verifyNothingWritten();
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closedAt()).isNull();
        assertThat(user.username()).isEqualTo("closing_1");
    }

    @Test
    void aClosingStaffAccountIsSkippedWithoutCountingOrWriting() {
        user.replaceRole(UserRole.MODERATOR);

        assertThat(completion.complete(user.id())).isEqualTo(ClosureOutcome.SKIPPED_NOT_CUSTOMER);

        verifyNothingWritten();
        verifyNoInteractions(openWork);                                 // the role is checked before the open-work count
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closedAt()).isNull();
    }

    @Test
    void aClosedAccountIsAnIdempotentNoOpThatKeepsTheFirstCompletionTime() {
        when(credentials.hadStaffRole(user.id())).thenReturn(false);
        completion.complete(user.id());
        var firstClosedAt = user.closedAt();
        var firstUsername = user.username();
        org.mockito.Mockito.clearInvocations(removal, credentials, openWork);

        assertThat(completion.complete(user.id())).isEqualTo(ClosureOutcome.ALREADY_CLOSED);

        verifyNothingWritten();
        assertThat(user.closedAt()).isEqualTo(firstClosedAt);
        assertThat(user.username()).isEqualTo(firstUsername);
    }

    @Test
    void aFailureInTheRemovalStopsTheCompletionBeforeAnyCredentialOrUserChange() {
        doThrow(new IllegalStateException("synthetic")).when(removal).deleteFor(user.id());

        assertThatThrownBy(() -> completion.complete(user.id())).isInstanceOf(IllegalStateException.class);

        verifyNoInteractions(credentials);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closedAt()).isNull();
    }

    @Test
    void aFailureInTheCredentialRetirementStopsTheCompletionBeforeTheUserUpdate() {
        doThrow(new IllegalStateException("synthetic")).when(credentials).retire(user.id());

        assertThatThrownBy(() -> completion.complete(user.id())).isInstanceOf(IllegalStateException.class);

        verify(removal).deleteFor(user.id());
        verify(credentials, never()).hadStaffRole(any());
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closedAt()).isNull();
        assertThat(user.passwordHash()).isEqualTo("encoded");
    }

    @Test
    void aFailureReadingTheStaffHistoryPropagatesAndLeavesTheUserUnchanged() {
        when(credentials.hadStaffRole(any())).thenThrow(new IllegalStateException("synthetic"));

        assertThatThrownBy(() -> completion.complete(user.id())).isInstanceOf(IllegalStateException.class);

        assertThat(user.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(user.closedAt()).isNull();
    }

    @Test
    void theCompletionIsOneTransactionAndTheLockedEntryJoinsTheCallers() throws Exception {
        var complete = AccountClosureCompletion.class.getDeclaredMethod("complete", UUID.class);
        assertThat(complete.getAnnotation(Transactional.class)).as("@Transactional on complete").isNotNull();
        // completeLocked has no transaction of its own: E1 and complete(UUID) already hold the locked users row.
        var locked = AccountClosureCompletion.class.getDeclaredMethod("completeLocked", User.class, Instant.class);
        assertThat(locked.getAnnotation(Transactional.class)).as("@Transactional on completeLocked").isNull();
    }
}
