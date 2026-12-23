package bd.mediwish.auth;

import bd.mediwish.user.UserRepository;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Predicate;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.withSettings;
import static org.mockito.AdditionalAnswers.delegatesTo;

/** Forced transaction ordering with actual PostgreSQL waiting-state evidence, without production hooks. */
@Tag("integration")
@Tag("security")
@Tag("recovery")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class ConcurrentRoleChangeIT {
    private final AuthApi api = AuthApi.start(GatedWrites.class);
    private final Gates gates = api.app().bean(Gates.class);

    private AuthApi.StaffSession owner;
    @BeforeAll void provisionOwner() throws Exception { owner = api.signedInSuperAdmin(); }

    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void resetAndCheckLogs(CapturedOutput output) {
        gates.clear();
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void differentRoleCommandsWaitThenOnlyTheFirstVersionWins() throws Exception {
        var actor = api.signedInAdmin();
        var otherActor = api.signedInAdmin();
        var target = api.registered();
        UUID targetId = api.userId(target);
        var before = api.signIn(target);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = gates.role(targetId)) {
            var first = executor.submit(() -> api.putRole(actor.token(), targetId, "MODERATOR", 0));
            gate.awaitEntered();
            var second = executor.submit(() -> api.putRole(otherActor.token(), targetId, "DELIVERY_PERSON", 0));
            awaitWaiting("users", "user_sessions");
            gate.release();
            assertThat(first.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            assertError(second.get(15, TimeUnit.SECONDS), 409, "STALE_UPDATE");
        }
        assertChangedOnce(targetId, "MODERATOR");
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isOne();
        assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    @Test
    void identicalCommandsFromTwoAdminsWaitThenTheRetryWritesNothing() throws Exception {
        var actor = api.signedInAdmin();
        var otherActor = api.signedInAdmin();
        var target = api.registered();
        UUID targetId = api.userId(target);
        var before = api.signIn(target);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = gates.role(targetId)) {
            var first = executor.submit(() -> api.putRole(actor.token(), targetId, "MODERATOR", 0));
            gate.awaitEntered();
            var second = executor.submit(() -> api.putRole(otherActor.token(), targetId, "MODERATOR", 0));
            awaitWaiting("users", "user_sessions");
            gate.release();
            assertThat(first.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            var repeated = second.get(15, TimeUnit.SECONDS);
            assertThat(repeated.statusCode()).isEqualTo(200);
            assertThat(((Number) json(repeated).get("rolesVersion")).longValue()).isOne();
        }
        assertChangedOnce(targetId, "MODERATOR");
        assertThat(api.database().single("SELECT actor_user_id FROM user_role_changes WHERE target_user_id = ?",
                UUID.class, targetId)).isEqualTo(api.userId(actor.user()));
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isOne();
        assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void actorDemotionAndCommandRecheckTheActorInBothOrders(boolean demotionFirst) throws Exception {
        var actor = api.signedInAdmin();
        UUID actorId = api.userId(actor.user());
        var target = api.registered();
        UUID targetId = api.userId(target);
        var before = api.signIn(target);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = gates.role(demotionFirst ? actorId : targetId)) {
            var first = executor.submit(() -> demotionFirst
                    ? api.putRole(owner.token(), actorId, "CUSTOMER", 0)
                    : api.putRole(actor.token(), targetId, "MODERATOR", 0));
            gate.awaitEntered();
            var second = executor.submit(() -> demotionFirst
                    ? api.putRole(actor.token(), targetId, "MODERATOR", 0)
                    : api.putRole(owner.token(), actorId, "CUSTOMER", 0));
            awaitWaiting("users", "user_sessions");
            gate.release();
            assertThat(first.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            var losingOrder = second.get(15, TimeUnit.SECONDS);
            if (demotionFirst) assertError(losingOrder, 401, "AUTHENTICATION_REQUIRED");
            else assertThat(losingOrder.statusCode()).isEqualTo(200);
        }
        assertChangedOnce(actorId, "CUSTOMER");
        assertError(api.staffMe(actor.token()), 401, "AUTHENTICATION_REQUIRED");
        if (demotionFirst) {
            assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, targetId)).isZero();
            assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?", Long.class, targetId)).isZero();
            assertThat(api.profile(before.accessToken()).statusCode()).isEqualTo(200);
        } else {
            assertChangedOnce(targetId, "MODERATOR");
            assertThat(api.database().single("SELECT actor_user_id FROM user_role_changes WHERE target_user_id = ?",
                    UUID.class, targetId)).isEqualTo(actorId);
            assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        }
    }
    @Test
    void aCommandAuthenticatedBeforeActorDemotionRechecksBeforeChangingAnotherUser() throws Exception {
        var actor = api.signedInAdmin();
        UUID actorId = api.userId(actor.user());
        var target = api.registered();
        UUID targetId = api.userId(target);
        var targetSession = api.signIn(target);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = gates.command(targetId)) {
            var command = executor.submit(() -> api.putRole(actor.token(), targetId, "MODERATOR", 0));
            gate.awaitEntered(); // The HTTP bearer filter has already authenticated the Admin.
            assertThat(api.putRole(owner.token(), actorId, "CUSTOMER", 0).statusCode()).isEqualTo(200);
            gate.release(); // The command must now recheck the committed role and revoked session.
            assertError(command.get(15, TimeUnit.SECONDS), 403, "ACCESS_DENIED");
        }
        assertChangedOnce(actorId, "CUSTOMER");
        assertError(api.staffMe(actor.token()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, targetId))
                .isEqualTo("CUSTOMER");
        assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, targetId)).isZero();
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                Long.class, targetId)).isZero();
        assertThat(api.profile(targetSession.accessToken()).statusCode()).isEqualTo(200);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void refreshAndRevocationLeaveNoUsableTargetSessionInBothOrders(boolean refreshFirst) throws Exception {
        var actor = api.signedInAdmin();
        var target = api.registered();
        UUID targetId = api.userId(target);
        var before = api.signIn(target);
        api.csrf();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = gates.role(targetId, refreshFirst)) {
            var change = executor.submit(() -> api.putRole(actor.token(), targetId, "MODERATOR", 0));
            gate.awaitEntered();
            var refresh = executor.submit(() -> api.refresh(before.refreshToken()));
            AuthApi.Session refreshed = null;
            if (refreshFirst) refreshed = api.session(refresh.get(15, TimeUnit.SECONDS));
            else awaitWaiting("user_sessions", null);
            gate.release();
            assertThat(change.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            if (refreshFirst) {
                assertError(api.profile(refreshed.accessToken()), 401, "AUTHENTICATION_REQUIRED");
                assertError(api.refresh(refreshed.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
            } else assertError(refresh.get(15, TimeUnit.SECONDS), 401, "AUTHENTICATION_REQUIRED");
        }
        assertChangedOnce(targetId, "MODERATOR");
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isOne();
        assertNoActiveSession(targetId);
        assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void passwordSignInUsesTheCommittedRoleOrIsRevokedInBothOrders(boolean roleFirst) throws Exception {
        var target = api.registered();
        UUID targetId = api.userId(target);
        var before = api.signIn(target);
        api.csrf();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = roleFirst ? gates.role(targetId, true)
                     : gates.token(token -> token.generation() == 0 && token.session().user().id().equals(targetId))) {
            var first = executor.submit(() -> roleFirst
                    ? api.putRole(owner.token(), targetId, "MODERATOR", 0)
                    : api.login(target.username(), target.password()));
            gate.awaitEntered();
            var second = executor.submit(() -> roleFirst
                    ? api.login(target.username(), target.password())
                    : api.putRole(owner.token(), targetId, "MODERATOR", 0));
            awaitWaiting("users", "user_sessions");
            gate.release();
            var changed = roleFirst ? first.get(15, TimeUnit.SECONDS) : second.get(15, TimeUnit.SECONDS);
            var signedIn = roleFirst ? second.get(15, TimeUnit.SECONDS) : first.get(15, TimeUnit.SECONDS);
            assertThat(changed.statusCode()).isEqualTo(200);
            var session = api.session(signedIn);
            if (roleFirst) {
                assertThat(json(api.staffMe(session.accessToken()))).containsEntry("roles", java.util.List.of("MODERATOR"));
                api.session(api.refresh(session.refreshToken()));
                assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE user_id = ? "
                        + "AND revoked_at IS NULL AND expires_at > now()", Long.class, targetId)).isOne();
            } else {
                assertError(api.profile(session.accessToken()), 401, "AUTHENTICATION_REQUIRED");
                assertError(api.refresh(session.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
                assertNoActiveSession(targetId);
            }
        }
        assertChangedOnce(targetId, "MODERATOR");
        assertThat(api.revoked(target, RevocationReason.ROLE_CHANGED)).isEqualTo(roleFirst ? 1 : 2);
        assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }
    /**
     * A role change and a request of that User meet on the User row: whichever comes second waits, and an old token
     * never gets the rights of the new role.
     */
    @ParameterizedTest(name = "{0} to {1}, change first {2}: the read gets {3}")
    @CsvSource({"MODERATOR, ADMIN, true, 401", "MODERATOR, ADMIN, false, 403",
            "ADMIN, MODERATOR, true, 401", "ADMIN, MODERATOR, false, 200"})
    void aRoleChangeAndARequestOfThatUserWaitForEachOther(String oldRole, String newRole, boolean changeFirst,
                                                          int readStatus) throws Exception {
        var user = api.registered();
        api.grantRole(user, oldRole);
        UUID userId = api.userId(user);
        UUID subject = api.userId(api.registered());
        String oldToken = api.signIn(user).accessToken();
        boolean demotion = oldRole.equals("ADMIN");
        Callable<HttpResponse<String>> change = () -> api.putRole(owner.token(), userId, newRole, 0);
        // A demoted Admin reads a profile, which is audited; a promoted Moderator tries an Admin read.
        Callable<HttpResponse<String>> request = () -> demotion ? api.adminProfile(oldToken, subject)
                : api.adminUser(oldToken, userId);
        HttpResponse<String> read;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var gate = changeFirst ? gates.role(userId) : gates.authentication(userId)) {
            var first = executor.submit(changeFirst ? change : request);
            gate.awaitEntered();
            var second = executor.submit(changeFirst ? request : change);
            // Without a coherent User lock, the change commits in this gap and the old token takes the new role.
            boolean competitorWaited = waitingForLock("users", "user_sessions");
            if (!competitorWaited && !changeFirst) {
                assertThat(second.get(15, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            }
            gate.release();
            read = changeFirst ? second.get(15, TimeUnit.SECONDS) : first.get(15, TimeUnit.SECONDS);
            assertThat(read.statusCode()).as("the read of the old token").isEqualTo(readStatus);
            var changed = changeFirst ? first.get(15, TimeUnit.SECONDS) : second.get(15, TimeUnit.SECONDS);
            assertThat(changed.statusCode()).isEqualTo(200);
            assertThat(competitorWaited).as("the competing operation waited on the User row lock").isTrue();
        }
        switch (readStatus) {
            case 401 -> assertError(read, 401, "AUTHENTICATION_REQUIRED");
            case 403 -> assertError(read, 403, "ACCESS_DENIED");
            default -> assertThat(json(read)).containsOnlyKeys(AdminProfileIT.DETAIL);
        }
        if (demotion) {
            assertThat(api.database().single("SELECT count(*) FROM admin_profile_access_events "
                    + "WHERE request_id::text = ? AND kind = 'PROFILE_VIEW'", Long.class,
                    read.headers().firstValue("X-Request-ID").orElseThrow()))
                    .as("only the read that succeeded is audited").isEqualTo(readStatus == 200 ? 1 : 0);
        }
        assertChangedOnce(userId, newRole);
        assertNoActiveSession(userId);
        assertError(api.adminUser(oldToken, userId), 401, "AUTHENTICATION_REQUIRED");
    }

    private void assertNoActiveSession(UUID userId) throws Exception {
        assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE user_id = ? "
                + "AND revoked_at IS NULL AND expires_at > now()", Long.class, userId)).isZero();
    }
    private void assertChangedOnce(UUID targetId, String role) throws Exception {
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, targetId)).isEqualTo(role);
        assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, targetId)).isOne();
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?", Long.class, targetId)).isOne();
    }

    /** Polls an observable lock wait in this owned schema; the brief delay only paces polling. */
    private void awaitWaiting(String table, String excludedTable) throws Exception {
        assertThat(waitingForLock(table, excludedTable))
                .as("the competing transaction waited on the expected row lock").isTrue();
    }

    private boolean waitingForLock(String table, String excludedTable) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(3).toNanos();
        do {
            long waiting = api.database().single("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND usename = current_user AND wait_event_type = 'Lock' AND query LIKE ? AND query LIKE ? "
                    + "AND query NOT LIKE ?", Long.class, "%" + api.database().schema() + "%", "%" + table + "%",
                    excludedTable == null ? "%not_a_real_table_name%" : "%" + excludedTable + "%");
            if (waiting >= 1) return true;
            Thread.sleep(10);
        } while (System.nanoTime() < deadline);
        return false;
    }

    static final class Gate implements AutoCloseable {
        private final CountDownLatch entered = new CountDownLatch(1);
        private final CountDownLatch released = new CountDownLatch(1);
        private final AtomicBoolean unused = new AtomicBoolean(true);
        void stopOnce() throws InterruptedException {
            if (!unused.compareAndSet(true, false)) return;
            entered.countDown();
            if (!released.await(8, TimeUnit.SECONDS)) throw new AssertionError("transaction gate was not released");
        }
        void awaitEntered() throws InterruptedException {
            assertThat(entered.await(5, TimeUnit.SECONDS)).as("first operation reached its held transaction boundary").isTrue();
        }
        void release() { released.countDown(); }
        @Override public void close() { release(); }
    }

    static final class Gates {
        volatile UUID commandTarget;
        volatile Gate commandGate;
        volatile UUID authenticationUser;
        volatile Gate authenticationGate;
        volatile UUID roleUser;
        volatile Gate roleGate;
        volatile boolean roleBefore;
        volatile Predicate<UserSessionRefreshToken> tokenMatches;
        volatile Gate tokenGate;
        Gate command(UUID targetId) { commandTarget = targetId; return commandGate = new Gate(); }
        Gate authentication(UUID userId) { authenticationUser = userId; return authenticationGate = new Gate(); }
        Gate role(UUID userId) { return role(userId, false); }
        Gate role(UUID userId, boolean before) { roleBefore = before; roleUser = userId; return roleGate = new Gate(); }
        Gate token(Predicate<UserSessionRefreshToken> matches) { tokenMatches = matches; return tokenGate = new Gate(); }
        void clear() {
            if (commandGate != null) commandGate.release();
            if (authenticationGate != null) authenticationGate.release();
            if (roleGate != null) roleGate.release();
            if (tokenGate != null) tokenGate.release();
            commandGate = null; commandTarget = null;
            authenticationGate = null; authenticationUser = null;
            roleGate = null; tokenGate = null; roleUser = null; tokenMatches = null;
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class GatedWrites {
        @Bean Gates transactionGates() { return new Gates(); }
        @Bean static BeanPostProcessor holdTransactionWriters(Gates gates) {
            return new BeanPostProcessor() {
                @Override public Object postProcessAfterInitialization(Object bean, String name) {
                    if (bean instanceof SessionService service) {
                        var wrapped = mock(SessionService.class, withSettings().defaultAnswer(delegatesTo(service)));
                        doAnswer(invocation -> {
                            Gate gate = gates.roleGate;
                            boolean matches = gate != null && invocation.getArgument(0).equals(gates.roleUser)
                                    && invocation.getArgument(1) == RevocationReason.ROLE_CHANGED;
                            if (matches && gates.roleBefore) gate.stopOnce();
                            service.revokeAllForUser(invocation.getArgument(0), invocation.getArgument(1));
                            if (matches && !gates.roleBefore) gate.stopOnce();
                            return null;
                        }).when(wrapped).revokeAllForUser(any(UUID.class), any(RevocationReason.class));
                        doAnswer(invocation -> {
                            service.requireActive(invocation.getArgument(0), invocation.getArgument(1),
                                    invocation.getArgument(2));
                            Gate gate = gates.authenticationGate;
                            if (gate != null && invocation.getArgument(1).equals(gates.authenticationUser)) gate.stopOnce();
                            return null;
                        }).when(wrapped).requireActive(any(UUID.class), any(UUID.class), any(Instant.class));
                        return wrapped;
                    }
                    if (bean instanceof UserRepository repository) {
                        var wrapped = mock(UserRepository.class, withSettings().defaultAnswer(delegatesTo(repository)));
                        doAnswer(invocation -> {
                            java.util.Collection<UUID> ids = invocation.getArgument(0);
                            Gate gate = gates.commandGate;
                            if (gate != null && ids.contains(gates.commandTarget)) gate.stopOnce();
                            return repository.findAllByIdForUpdate(ids);
                        }).when(wrapped).findAllByIdForUpdate(anyCollection());
                        return wrapped;
                    }
                    if (bean instanceof UserSessionRefreshTokenRepository repository) {
                        var wrapped = mock(UserSessionRefreshTokenRepository.class, withSettings().defaultAnswer(delegatesTo(repository)));
                        doAnswer(invocation -> {
                            Object result = repository.save(invocation.getArgument(0));
                            Gate gate = gates.tokenGate;
                            var matches = gates.tokenMatches;
                            if (gate != null && matches != null && matches.test(invocation.getArgument(0))) gate.stopOnce();
                            return result;
                        }).when(wrapped).save(any(UserSessionRefreshToken.class));
                        return wrapped;
                    }
                    return bean;
                }
            };
        }
    }
}
