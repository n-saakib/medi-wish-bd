package bd.mediwish.auth;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import bd.mediwish.auth.AccountRecoveryService.CheckCommand;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.*;

/**
 * U1-06 to U1-10 and the service's authorization, replay and completion paths, over mocked persistence. Ticket 47 U-B7
 * adds the closed-account rows (plan D10): a {@code CLOSED} target is not found by the overview or a check, and a
 * {@code CLOSED} Customer's live code is never exchanged, so no password changes.
 */
class AccountRecoveryServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-05T09:50:00Z");
    private static final String CODE = "7KQ2M9XD4HTR";

    private final UserRepository users = mock(UserRepository.class);
    private final AccountRecoveryCheckRepository checks = mock(AccountRecoveryCheckRepository.class);
    private final SessionService sessions = mock(SessionService.class);
    private final CurrentPasswordConfirmation currentPassword = mock(CurrentPasswordConfirmation.class);
    private final SecurityAuditLog audit = mock(SecurityAuditLog.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final User admin = new User("admin.test", "01711111111", null, "admin-hash");
    private final User customer = new User("customer.test", "01722222222", "customer@example.test", "old-hash");
    private AccountRecoveryService service;
    private CurrentUser principal;

    @BeforeEach
    void setUp() {
        admin.replaceRole(UserRole.ADMIN);
        principal = new CurrentUser(admin.id(), UUID.randomUUID(), UserProfile.from(admin), Set.of(UserRole.ADMIN),
                Set.of("ROLE_ADMIN"));
        when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        when(checks.save(any())).thenAnswer(call -> call.getArgument(0));
        when(passwords.encode("new-secret")).thenReturn("new-hash");
        service = new AccountRecoveryService(users, checks, sessions, currentPassword, audit, passwords, transactions,
                Clock.fixed(NOW, ZoneOffset.UTC), new SecureRandom());
    }

    // ---- record a check ----

    @Test
    void aNotVerifiedCheckIsRecordedWithoutACodeAndLeavesALiveCodeAlone() {
        locked(admin, customer);
        var result = service.recordCheck(principal, customer.id(), command(Outcome.NOT_VERIFIED));
        var saved = saved();
        assertThat(saved.outcome()).isEqualTo(Outcome.NOT_VERIFIED);
        assertThat(saved.codeHash()).isNull();
        assertThat(saved.codeExpiresAt()).isNull();
        assertThat(result.recoveryCode()).isNull();
        assertThat(result.codeExpiresAt()).isNull();
        assertThat(result.replayed()).isFalse();
        assertThat(result.username()).isEqualTo("customer.test");
        verify(checks, never()).endLiveCodes(any());
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    @Test
    void aVerifiedCheckEndsTheEarlierLiveCodeBeforeInsertingItsOwn() {
        locked(admin, customer);
        var command = command(Outcome.VERIFIED);
        var result = service.recordCheck(principal, customer.id(), command);
        var ordering = inOrder(users, sessions, currentPassword, checks);
        ordering.verify(users).findAllByIdForUpdate(Set.of(admin.id(), customer.id()));
        ordering.verify(sessions).requireActive(principal.sessionId(), admin.id(), NOW);
        ordering.verify(currentPassword).confirm(admin, "admin-secret");
        ordering.verify(checks).findByCommandId(command.commandId());
        ordering.verify(checks).endLiveCodes(customer.id());
        ordering.verify(checks).save(any());
        var saved = saved();
        assertThat(result.recoveryCode()).matches("[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}");
        assertThat(saved.codeHash()).isEqualTo(AccountRecoveryRules.verifier(AccountRecoveryRules.normalize(result.recoveryCode())));
        assertThat(result.codeExpiresAt()).isEqualTo(NOW.plus(AccountRecoveryRules.CODE_LIFETIME)).isEqualTo(saved.codeExpiresAt());
        assertThat(result.checkId()).isEqualTo(saved.id());
        assertThat(result.recordedAt()).isEqualTo(NOW);
        assertThat(saved.actorUserId()).isEqualTo(admin.id());
        assertThat(saved.targetUserId()).isEqualTo(customer.id());
        assertThat(saved.commandId()).isEqualTo(command.commandId());
        assertThat(result.toString()).doesNotContain(result.recoveryCode());
        assertThat(command.toString()).doesNotContain("admin-secret");
        verifyNoInteractions(audit);
    }

    @Test
    void anIdenticalReplayReturnsTheRecordedCheckWithoutACodeOrAWrite() {
        locked(admin, customer);
        var command = command(Outcome.VERIFIED);
        var earlier = new AccountRecoveryCheck(command.commandId(), NOW.minusSeconds(60), admin.id(), customer.id(),
                Method.VIDEO_CALL, Outcome.VERIFIED, "request", AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(1740));
        when(checks.findByCommandId(command.commandId())).thenReturn(Optional.of(earlier));
        var result = service.recordCheck(principal, customer.id(), command);
        assertThat(result.replayed()).isTrue();
        assertThat(result.recoveryCode()).isNull();
        assertThat(result.codeExpiresAt()).isNull();
        assertThat(result.checkId()).isEqualTo(earlier.id());
        assertThat(result.recordedAt()).isEqualTo(earlier.occurredAt());
        verify(currentPassword).confirm(admin, "admin-secret");
        verify(checks, never()).save(any());
        verify(checks, never()).endLiveCodes(any());
    }

    @Test
    void aReusedCommandIdWithOtherDataIsAConflict() {
        var otherCustomer = new User("other.test", "01733333333", null, "hash");
        var command = command(Outcome.VERIFIED);
        var cases = List.of(
                new AccountRecoveryCheck(command.commandId(), NOW, admin.id(), customer.id(), Method.IN_PERSON, Outcome.VERIFIED, null,
                        AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(60)),
                new AccountRecoveryCheck(command.commandId(), NOW, admin.id(), customer.id(), Method.VIDEO_CALL, Outcome.NOT_VERIFIED, null,
                        null, null),
                new AccountRecoveryCheck(command.commandId(), NOW, admin.id(), otherCustomer.id(), Method.VIDEO_CALL, Outcome.VERIFIED, null,
                        AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(60)),
                new AccountRecoveryCheck(command.commandId(), NOW, UUID.randomUUID(), customer.id(), Method.VIDEO_CALL, Outcome.VERIFIED, null,
                        AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(60)));
        locked(admin, customer);
        for (var earlier : cases) {
            when(checks.findByCommandId(command.commandId())).thenReturn(Optional.of(earlier));
            assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command))
                    .isInstanceOf(RecoveryCommandConflictException.class);
        }
        verify(checks, never()).save(any());
        verify(checks, never()).endLiveCodes(any());
    }

    @Test
    void aWrongAdminPasswordOrAnExhaustedWindowWritesNoCheckAndIssuesNoCode() {
        locked(admin, customer);
        for (var refusal : List.<Class<? extends RuntimeException>>of(CurrentPasswordInvalidException.class,
                TooManyAttemptsException.class)) {
            doThrow(refusal).when(currentPassword).confirm(admin, "admin-secret");
            assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                    .isInstanceOf(refusal);
        }
        verify(checks, never()).findByCommandId(any());
        verify(checks, never()).save(any());
        verify(checks, never()).endLiveCodes(any());
    }

    @Test
    void aRefusedTargetIsRefusedBeforeThePasswordIsChecked() {
        var moderator = new User("moderator.test", "01744444444", null, "hash");
        moderator.replaceRole(UserRole.MODERATOR);
        var otherAdmin = new User("admin.two", "01755555555", null, "hash");
        otherAdmin.replaceRole(UserRole.ADMIN);
        var delivery = new User("delivery.test", "01766666666", null, "hash");
        delivery.replaceRole(UserRole.DELIVERY_PERSON);
        for (var target : List.of(moderator, otherAdmin, delivery)) {
            locked(admin, target);
            assertThatThrownBy(() -> service.recordCheck(principal, target.id(), command(Outcome.VERIFIED)))
                    .isInstanceOf(AccountRecoveryRefusedException.class);
        }
        when(users.findAllByIdForUpdate(Set.of(admin.id()))).thenReturn(List.of(admin));
        assertThatThrownBy(() -> service.recordCheck(principal, admin.id(), command(Outcome.VERIFIED)))
                .isInstanceOf(AccountRecoveryRefusedException.class);
        verifyNoInteractions(currentPassword);
        verify(checks, never()).save(any());
    }

    @Test
    void anInactiveSessionANonAdminActorAndUnknownUsersAreRefusedBeforeAnyWork() {
        locked(admin, customer);
        doThrow(AuthenticationRequiredException.class).when(sessions).requireActive(principal.sessionId(), admin.id(), NOW);
        assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                .isInstanceOf(AccessDeniedException.class);
        when(users.findAllByIdForUpdate(anyCollection())).thenReturn(List.of(admin));
        assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                .as("the session is checked before the target's existence").isInstanceOf(AccessDeniedException.class);
        locked(admin, customer);
        reset(sessions);

        admin.replaceRole(UserRole.MODERATOR);
        assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                .isInstanceOf(AccessDeniedException.class);
        admin.replaceRole(UserRole.ADMIN);

        when(users.findAllByIdForUpdate(anyCollection())).thenReturn(List.of(admin));
        assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                .isInstanceOf(UserNotFoundException.class);
        when(users.findAllByIdForUpdate(anyCollection())).thenReturn(List.of(customer));
        assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(Outcome.VERIFIED)))
                .isInstanceOf(AuthenticationRequiredException.class);
        verifyNoInteractions(currentPassword);
        verify(checks, never()).save(any());
    }

    // ---- read ----

    @Test
    void theOverviewShowsOnlyAUsableLiveCodeAndTheBoundedHistory() {
        when(users.findById(customer.id())).thenReturn(Optional.of(customer));
        var live = new AccountRecoveryCheck(UUID.randomUUID(), NOW.minusSeconds(60), admin.id(), customer.id(), Method.VIDEO_CALL,
                Outcome.VERIFIED, null, AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(1740));
        when(checks.findLiveForTarget(customer.id())).thenReturn(Optional.of(live));
        var overview = service.overview(principal, customer.id());
        assertThat(overview.eligibility()).isEqualTo(AccountRecoveryRules.Decision.ELIGIBLE);
        assertThat(overview.pendingCodeExpiresAt()).isEqualTo(NOW.plusSeconds(1740));
        verify(checks).findLatestForTarget(eq(customer.id()), argThat(page -> page.getPageSize() == 20 && page.getPageNumber() == 0));

        var expired = new AccountRecoveryCheck(UUID.randomUUID(), NOW.minusSeconds(1800), admin.id(), customer.id(), Method.VIDEO_CALL,
                Outcome.VERIFIED, null, AccountRecoveryRules.verifier(CODE), NOW);
        when(checks.findLiveForTarget(customer.id())).thenReturn(Optional.of(expired));
        assertThat(service.overview(principal, customer.id()).pendingCodeExpiresAt()).isNull();

        when(users.findById(admin.id())).thenReturn(Optional.of(admin));
        assertThat(service.overview(principal, admin.id()).eligibility()).isEqualTo(AccountRecoveryRules.Decision.SELF);
        when(users.findById(any())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.overview(principal, UUID.randomUUID())).isInstanceOf(UserNotFoundException.class);
    }

    @Test
    void theOverviewMapsHistoryRowsLabelsStaffAndDeniesANonAdmin() {
        var row = mock(AccountRecoveryCheckRepository.History.class);
        var checkId = UUID.randomUUID();
        when(row.getCheckId()).thenReturn(checkId);
        when(row.getRecordedAt()).thenReturn(NOW.minusSeconds(600));
        when(row.getActorUsername()).thenReturn(null);
        when(row.getMethod()).thenReturn(Method.IN_PERSON);
        when(row.getOutcome()).thenReturn(Outcome.VERIFIED);
        when(row.getCompletedAt()).thenReturn(NOW.minusSeconds(60));
        when(users.findById(customer.id())).thenReturn(Optional.of(customer));
        when(checks.findLatestForTarget(eq(customer.id()), any())).thenReturn(List.of(row));
        assertThat(service.overview(principal, customer.id()).checks()).containsExactly(new AccountRecoveryService.CheckSummary(
                checkId, NOW.minusSeconds(600), null, Method.IN_PERSON, Outcome.VERIFIED, NOW.minusSeconds(60)));

        var moderator = new User("moderator.test", "01744444444", null, "hash");
        moderator.replaceRole(UserRole.MODERATOR);
        when(users.findById(moderator.id())).thenReturn(Optional.of(moderator));
        assertThat(service.overview(principal, moderator.id()).eligibility()).isEqualTo(AccountRecoveryRules.Decision.NOT_CUSTOMER);

        var moderatorActor = new CurrentUser(moderator.id(), UUID.randomUUID(), UserProfile.from(moderator),
                Set.of(UserRole.MODERATOR), Set.of("ROLE_MODERATOR"));
        assertThatThrownBy(() -> service.overview(moderatorActor, customer.id())).isInstanceOf(AccessDeniedException.class);
    }

    // ---- complete ----

    @Test
    void theRightCodeChangesOnlyThePasswordEndsTheCodeAndRevokesEverySession() {
        ReflectionTestUtils.setField(customer, "accountState", AccountState.CLOSURE_REQUESTED);
        customer.updateProfile("Customer Name", "01722222222", "customer@example.test", LocalDate.of(1990, 1, 1));
        customer.bumpProfileVersion();
        var check = liveCheck();
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(check));

        service.complete("customer.test", CODE, "new-secret");

        var ordering = inOrder(passwords, users, checks, sessions, audit);
        ordering.verify(passwords).encode("new-secret");
        ordering.verify(users).findByUsernameForUpdate("customer.test");
        ordering.verify(checks).findLiveForTargetForUpdate(customer.id());
        ordering.verify(sessions).revokeAllForUser(customer.id(), RevocationReason.ACCOUNT_RECOVERY);
        ordering.verify(audit).record(SecurityAuditEvent.Type.ACCOUNT_RECOVERY_COMPLETED, customer.id(), null);
        assertThat(customer.passwordHash()).isEqualTo("new-hash");
        assertThat(check.codeHash()).isNull();
        assertThat(check.completedAt()).isEqualTo(NOW);
        assertThat(customer.role()).isEqualTo(UserRole.CUSTOMER);
        assertThat(customer.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(customer.profileVersion()).isEqualTo(1);
        assertThat(customer.mobile()).isEqualTo("01722222222");
        assertThat(customer.email()).isEqualTo("customer@example.test");
        assertThat(customer.fullName()).isEqualTo("Customer Name");
        assertThat(customer.rolesVersion()).isZero();
    }

    @Test
    void aWrongCodeIsCountedAuditedAndRefusedWithTheUniformError() {
        var check = liveCheck();
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(check));
        assertThatThrownBy(() -> service.complete("customer.test", "7KQ2M9XD4HTS", "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        assertThat(check.wrongCodes()).isEqualTo(1);
        assertThat(check.codeHash()).isNotNull();
        verify(audit).record(SecurityAuditEvent.Type.ACCOUNT_RECOVERY_CODE_FAILED, customer.id(), null);
        verify(transactions).commit(any());
        assertUnchanged(check);
    }

    @Test
    void anExpiredCodeIsEndedWithoutCountingCommittedAndRefused() {
        var expired = new AccountRecoveryCheck(UUID.randomUUID(), NOW.minusSeconds(1800), admin.id(), customer.id(),
                Method.VIDEO_CALL, Outcome.VERIFIED, null, AccountRecoveryRules.verifier(CODE), NOW);
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(expired));
        assertThatThrownBy(() -> service.complete("customer.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        assertThat(expired.codeHash()).isNull();
        assertThat(expired.wrongCodes()).isZero();
        verify(transactions).commit(any());
        verifyNoInteractions(audit);
        assertUnchanged(expired);
    }

    @Test
    void theFifthWrongCodeIsAuditedCommittedAndVoidsTheCodeSoTheRightCodeIsThenRefused() {
        var check = liveCheck();
        for (int wrong = 0; wrong < 4; wrong++) check.countWrongCode();
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(check));
        assertThatThrownBy(() -> service.complete("customer.test", "7KQ2M9XD4HTS", "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        assertThat(check.wrongCodes()).isEqualTo(5);
        assertThat(check.codeHash()).isNull();
        verify(audit).record(SecurityAuditEvent.Type.ACCOUNT_RECOVERY_CODE_FAILED, customer.id(), null);
        verify(transactions).commit(any());

        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.complete("customer.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        verifyNoMoreInteractions(audit);
        assertUnchanged(check);
    }

    @Test
    void anUnknownUsernameANonCustomerAndNoLiveCodeAreTheSameInvalidCode() {
        when(users.findByUsernameForUpdate("ghost.test")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.complete("ghost.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);

        var check = liveCheck();
        customer.replaceRole(UserRole.DELIVERY_PERSON);
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(check));
        assertThatThrownBy(() -> service.complete("customer.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        assertThat(check.codeHash()).isNotNull();
        verify(checks, never()).findLiveForTargetForUpdate(any());

        customer.replaceRole(UserRole.CUSTOMER);
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.complete("customer.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);
        verifyNoInteractions(audit);
        assertThat(customer.passwordHash()).isEqualTo("old-hash");
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    // ---- Ticket 47 U-B7: a closed account cannot be recovered ----

    /** A former staff account keeps its username after completion (C14), so the username lookups can still find it. */
    private void close(User user) {
        user.requestClosure(NOW.minusSeconds(3600));
        user.completeClosure(NOW.minusSeconds(60), true);
        assertThat(user.accountState()).isEqualTo(AccountState.CLOSED);
    }

    @Test
    void theOverviewOfAClosedTargetIsNotFoundAndReadsNoChecks() {
        close(customer);
        when(users.findById(customer.id())).thenReturn(Optional.of(customer));

        assertThatThrownBy(() -> service.overview(principal, customer.id())).isInstanceOf(UserNotFoundException.class);

        verifyNoInteractions(checks);
    }

    @Test
    void aCheckForAClosedTargetIsNotFoundBeforeThePasswordIsCheckedOrAnythingIsWritten() {
        close(customer);
        locked(admin, customer);

        for (var outcome : Outcome.values()) {
            assertThatThrownBy(() -> service.recordCheck(principal, customer.id(), command(outcome)))
                    .isInstanceOf(UserNotFoundException.class);
        }

        verifyNoInteractions(currentPassword, audit);
        verify(checks, never()).findByCommandId(any());
        verify(checks, never()).endLiveCodes(any());
        verify(checks, never()).save(any());
    }

    @Test
    void aClosingTargetStillGetsAnOverviewAndACheck() {
        customer.requestClosure(NOW.minusSeconds(60));
        when(users.findById(customer.id())).thenReturn(Optional.of(customer));
        locked(admin, customer);

        assertThat(service.overview(principal, customer.id()).eligibility()).isEqualTo(AccountRecoveryRules.Decision.ELIGIBLE);
        assertThat(service.recordCheck(principal, customer.id(), command(Outcome.NOT_VERIFIED)).username())
                .isEqualTo("customer.test");
    }

    @Test
    void aClosedCustomersLiveCodeIsNeverExchangedAndNoPasswordOrSessionChanges() {
        var check = liveCheck();
        close(customer);
        when(users.findByUsernameForUpdate("customer.test")).thenReturn(Optional.of(customer));
        when(checks.findLiveForTargetForUpdate(customer.id())).thenReturn(Optional.of(check));

        assertThatThrownBy(() -> service.complete("customer.test", CODE, "new-secret"))
                .isInstanceOf(RecoveryCodeInvalidException.class);

        verify(checks, never()).findLiveForTargetForUpdate(any());
        verifyNoInteractions(audit);
        assertThat(customer.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);
        assertThat(check.codeHash()).isNotNull();
        assertThat(check.completedAt()).isNull();
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    @Test
    void theSecondBarrierRefusesAClosedPasswordEvenIfTheFilterIsBypassed() {
        close(customer);

        assertThatThrownBy(() -> customer.replacePasswordHash("new-hash")).isInstanceOf(IllegalStateException.class);

        assertThat(customer.passwordHash()).isEqualTo(User.CLOSED_PASSWORD);
    }

    private void assertUnchanged(AccountRecoveryCheck check) {
        assertThat(customer.passwordHash()).isEqualTo("old-hash");
        assertThat(check.completedAt()).isNull();
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    private AccountRecoveryCheck liveCheck() {
        return new AccountRecoveryCheck(UUID.randomUUID(), NOW.minusSeconds(60), admin.id(), customer.id(), Method.VIDEO_CALL,
                Outcome.VERIFIED, null, AccountRecoveryRules.verifier(CODE), NOW.plusSeconds(1740));
    }

    private void locked(User... lockedUsers) {
        when(users.findAllByIdForUpdate(anyCollection())).thenReturn(List.of(lockedUsers));
    }

    private AccountRecoveryCheck saved() {
        var captor = ArgumentCaptor.forClass(AccountRecoveryCheck.class);
        verify(checks).save(captor.capture());
        return captor.getValue();
    }

    private static CheckCommand command(Outcome outcome) {
        return new CheckCommand(UUID.randomUUID(), Method.VIDEO_CALL, outcome, "admin-secret");
    }
}
