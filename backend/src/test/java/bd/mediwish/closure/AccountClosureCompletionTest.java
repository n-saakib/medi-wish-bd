package bd.mediwish.closure;

import bd.mediwish.auth.ClosedAccountCredentials;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InOrder;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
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

    private enum Standing { MISSING, ACTIVE, CLOSING_WITH_AN_OPEN_ITEM, CLOSING_MODERATOR, CLOSED }

    private enum Step { REMOVAL, CREDENTIAL_RETIREMENT, STAFF_HISTORY }

    /** Every field the completion may write, and the ones it must keep. */
    private static List<Object> fields(User user) {
        return Arrays.asList(user.accountState(), user.role(), user.closureRequestedAt(), user.closedAt(),
                user.username(), user.fullName(), user.dateOfBirth(), user.mobile(), user.email(), user.passwordHash());
    }

    private static User closing() {
        var user = new User("closing_1", "01700000000", "closing@example.test", "encoded");
        user.requestClosure(REQUESTED);
        return user;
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

        completion.completeLocked(user, NOW);

        verify(users, never()).findByIdForUpdate(any());
        verify(openWork, never()).count(any());
        InOrder order = inOrder(removal, credentials);
        order.verify(removal).deleteFor(user.id());
        order.verify(credentials).retire(user.id());
        order.verify(credentials).hadStaffRole(user.id());
        assertThat(user.closedAt()).isEqualTo(MICROS);
    }

    @ParameterizedTest
    @CsvSource({"MISSING, NOT_FOUND", "ACTIVE, NOT_REQUESTED", "CLOSING_WITH_AN_OPEN_ITEM, WAITING",
            "CLOSING_MODERATOR, SKIPPED_NOT_CUSTOMER", "CLOSED, ALREADY_CLOSED"})
    void everyOtherOutcomeWritesNothingAndLeavesTheUserAsItWas(Standing standing, ClosureOutcome expected) {
        UUID id = user.id();
        switch (standing) {
            case MISSING -> {
                id = UUID.randomUUID();
                when(users.findByIdForUpdate(id)).thenReturn(Optional.empty());
            }
            case ACTIVE -> {
                user = new User("active_1", "01700000001", null, "encoded");
                id = user.id();
                when(users.findByIdForUpdate(id)).thenReturn(Optional.of(user));
            }
            case CLOSING_WITH_AN_OPEN_ITEM -> when(openWork.count(id)).thenReturn(1);
            case CLOSING_MODERATOR -> user.replaceRole(UserRole.MODERATOR);
            case CLOSED -> {
                completion.complete(id);
                clearInvocations(removal, credentials, openWork);
            }
        }
        var before = fields(user);

        assertThat(completion.complete(id)).isEqualTo(expected);

        verifyNoInteractions(removal, credentials);
        // A missing User and a staff account are answered before any Order is counted.
        if (standing == Standing.MISSING || standing == Standing.CLOSING_MODERATOR) verifyNoInteractions(openWork);
        assertThat(fields(user)).isEqualTo(before);
    }

    @ParameterizedTest
    @EnumSource(Step.class)
    void aFailureInAnyStepPropagatesBeforeTheUserIsChanged(Step failing) {
        var failure = new IllegalStateException("synthetic");
        switch (failing) {
            case REMOVAL -> doThrow(failure).when(removal).deleteFor(user.id());
            case CREDENTIAL_RETIREMENT -> doThrow(failure).when(credentials).retire(user.id());
            case STAFF_HISTORY -> when(credentials.hadStaffRole(user.id())).thenThrow(failure);
        }
        var before = fields(user);

        assertThatThrownBy(() -> completion.complete(user.id())).isSameAs(failure);

        if (failing == Step.REMOVAL) verifyNoInteractions(credentials);
        if (failing == Step.CREDENTIAL_RETIREMENT) {
            verify(removal).deleteFor(user.id());
            verify(credentials, never()).hadStaffRole(any());
        }
        assertThat(fields(user)).isEqualTo(before);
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
