package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.assertj.core.api.Assertions.*;

/**
 * Real blocked transactions prove that profile and contact saves, closure, refresh and the password attempt limit
 * serialize per User, and that a unique collision rolls the whole edit back.
 */
@Tag("integration")
@Tag("recovery")
@Tag("security")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class ConcurrentProfileIT {
    private final AuthApi api;

    ConcurrentProfileIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void differentEditsFromOneVersionSerializeToOneSaveAndOneStaleResponse() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String body = api.profileEdit(user, 0, "First Edit", null);
        String mobile = api.newUser().mobile();
        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> api.putProfile(token, body));
            var second = workers.submit(() -> api.putProfileWithPassword(token, 0, "Second Edit", user.email(), mobile,
                    null, user.password()));
            awaitBlocked(gate, 2);
            gate.commit();
            var responses = List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
            assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
            assertError(responses.stream().filter(r -> r.statusCode() == 409).findFirst().orElseThrow(), 409, "STALE_UPDATE");
            boolean mobileEditWon = responses.get(1).statusCode() == 200;
            assertThat(json(api.profileOf(token))).containsEntry("version", 1)
                    .containsEntry("fullName", mobileEditWon ? "Second Edit" : "First Edit")
                    .containsEntry("mobile", mobileEditWon ? mobile : user.mobile());
        }
    }

    @Test
    void identicalBlockedEditsBothSucceedAndBumpOnlyOnce() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String body = api.profileEdit(user, 0, "Same Edit", null);
        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> api.putProfile(token, body));
            var second = workers.submit(() -> api.putProfile(token, body));
            awaitBlocked(gate, 2);
            gate.commit();
            assertThat(first.get(10, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            assertThat(second.get(10, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            assertThat(json(api.profileOf(token))).containsEntry("version", 1).containsEntry("fullName", "Same Edit");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"email", "mobile"})
    void anUncommittedEmailOrMobileCollisionHitsTheDatabaseFallbackAndRollsBackTheWholeEdit(String field)
            throws Exception {
        var user = api.registered();
        var other = api.registered();
        String token = api.signIn(user).accessToken();
        boolean email = field.equals("email");
        String claimed = email ? api.track("racing." + UUID.randomUUID() + "@example.test") : api.newUser().mobile();
        try (var claimant = api.database().connect(); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            claimant.setAutoCommit(false);
            try (var statement = claimant.prepareStatement("UPDATE users SET " + field + " = ? WHERE id = ?")) {
                statement.setString(1, claimed); statement.setObject(2, api.userId(other)); statement.executeUpdate();
            }
            var save = workers.submit(() -> api.putProfileWithPassword(token, 0, "Must Roll Back",
                    email ? claimed : user.email(), email ? user.mobile() : claimed, null, user.password()));
            awaitBlocked(claimant, 1);
            claimant.commit();
            assertError(save.get(10, TimeUnit.SECONDS), 409, "DUPLICATE_USER");
            assertThat(json(api.profileOf(token))).containsEntry("fullName", null).containsEntry("email", user.email())
                    .containsEntry("mobile", user.mobile()).containsEntry("version", 0);
            assertThat(eventCount(user, email ? "EMAIL_CHANGED" : "MOBILE_CHANGED")).isZero();
        }
    }

    @Test
    void aClosureAndAnEditSerializeInBothOrders() {
        assertAll(this::anEditBehindAClosureWritesNothing, this::aClosureBehindAnEditApplies);
    }

    private void anEditBehindAClosureWritesNothing() throws Exception {
        var closing = api.registered();
        String closingToken = api.signIn(closing).accessToken();
        try (var gate = lock(api.userId(closing)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            try (var statement = gate.prepareStatement("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?")) {
                statement.setObject(1, api.userId(closing)); statement.executeUpdate();
            }
            String body = api.profileEdit(closing, 0, "Blocked Edit", null);
            var save = workers.submit(() -> api.putProfile(closingToken, body));
            awaitBlocked(gate, 1);
            gate.commit();
            assertError(save.get(10, TimeUnit.SECONDS), 409, "ACCOUNT_CLOSING");
            assertThat(json(api.profileOf(closingToken))).containsEntry("fullName", null).containsEntry("version", 0);
        }
    }

    private void aClosureBehindAnEditApplies() throws Exception {
        var user = api.registered();
        UUID id = api.userId(user);
        String token = api.signIn(user).accessToken();
        long lockKey = UUID.randomUUID().getMostSignificantBits();
        // A deferred trigger pauses the real HTTP PUT at commit while it still owns the User row.
        try (var commitGate = holdProfileCommit(id, lockKey);
             var gate = api.database().connect(); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            gate.setAutoCommit(false);
            try (var statement = gate.prepareStatement("SELECT pg_advisory_xact_lock(?)")) {
                statement.setLong(1, lockKey);
                statement.execute();
            }
            long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
            String body = api.profileEdit(user, 0, "Saved Before Closure", null);
            var save = workers.submit(() -> api.putProfile(token, body));
            awaitBlocked(gate, 1, deadline);
            var closure = workers.submit(() -> api.database().update(
                    "UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?", id));
            awaitBlocked(gate, 2, deadline);
            gate.commit();
            var saved = save.get(10, TimeUnit.SECONDS);
            assertThat(saved.statusCode()).isEqualTo(200);
            assertThat(json(saved)).containsEntry("fullName", "Saved Before Closure")
                    .containsEntry("accountState", "ACTIVE").containsEntry("version", 1);
            assertThat(closure.get(10, TimeUnit.SECONDS)).isOne();
            assertThat(json(api.profileOf(token))).containsEntry("fullName", "Saved Before Closure")
                    .containsEntry("accountState", "CLOSURE_REQUESTED").containsEntry("version", 1);
        }
    }

    @Test
    void aRefreshThatFinishesWhileAContactChangeWaitsIsRevokedByTheCommittedChange() throws Exception {
        var user = api.registered();
        var changingSession = api.signIn(user);
        var refreshingSession = api.signIn(user);
        String replacementEmail = api.track("refresh-race." + UUID.randomUUID() + "@example.test");
        String mobile = api.newUser().mobile();
        HttpResponse<String> change;
        HttpResponse<String> refresh;

        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var changeFuture = workers.submit(() -> api.putProfileWithPassword(changingSession.accessToken(), 0,
                    null, replacementEmail, mobile, null, user.password()));
            try {
                awaitBlocked(gate, 1);
                // Refresh does not lock the User row. Let it rotate S2 while the change is definitely in flight.
                refresh = api.refresh(refreshingSession.refreshToken());
            } finally {
                gate.commit();
            }
            change = changeFuture.get(15, TimeUnit.SECONDS);
        }

        assertThat(change.statusCode()).isEqualTo(200);
        assertThat(json(change)).containsEntry("email", replacementEmail).containsEntry("mobile", mobile);
        var rotated = api.session(refresh);
        assertThat(api.profile(changingSession.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.profile(refreshingSession.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(refreshingSession.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        var moved = new AuthApi.User(user.username(), mobile, replacementEmail, user.password());
        assertThat(api.revoked(moved, RevocationReason.EMAIL_CHANGED)).isOne();
    }

    @Test
    void twoWrongPasswordsRacingAtFourCountOnlyTheFifthAndRefuseTheOther() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String mobile = api.newUser().mobile();
        String wrong = api.track("incorrect-" + UUID.randomUUID().toString().substring(0, 12));
        for (int attempt = 0; attempt < 4; attempt++) {
            assertError(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, wrong),
                    400, "CURRENT_PASSWORD_INVALID");
        }
        List<HttpResponse<String>> responses;

        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> api.putProfileWithPassword(token, 0, null, user.email(), mobile, null,
                    wrong));
            var second = workers.submit(() -> api.putProfileWithPassword(token, 0, null, user.email(), mobile, null,
                    wrong));
            try {
                awaitBlocked(gate, 2);
            } finally {
                gate.commit();
            }
            responses = List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
        }

        assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(400, 429);
        assertError(responses.stream().filter(r -> r.statusCode() == 400).findFirst().orElseThrow(),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(responses.stream().filter(r -> r.statusCode() == 429).findFirst().orElseThrow(),
                429, "TOO_MANY_ATTEMPTS");
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(5);
        assertThat(eventCount(user, "CURRENT_PASSWORD_FAILED")).isEqualTo(5);
        assertThat(json(api.profileOf(token))).containsEntry("mobile", user.mobile()).containsEntry("version", 0);
    }

    private long eventCount(AuthApi.User user, String type) throws Exception {
        return api.database().single("SELECT count(*) FROM security_audit_events "
                + "WHERE subject_user_id = ? AND event_type = ?", Long.class, api.userId(user), type);
    }

    /** The trigger names one User and is dropped when the returned resource closes, so the shared schema stays clean. */
    private AutoCloseable holdProfileCommit(UUID id, long lockKey) throws Exception {
        api.database().update("CREATE FUNCTION hold_profile_commit() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN IF NEW.id = '" + id + "'::uuid AND NEW.account_state = 'ACTIVE' THEN "
                + "PERFORM pg_advisory_xact_lock(" + lockKey + "); END IF; RETURN NEW; END $$");
        api.database().update("CREATE CONSTRAINT TRIGGER hold_profile_commit AFTER UPDATE ON users "
                + "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hold_profile_commit()");
        return () -> {
            api.database().update("DROP TRIGGER hold_profile_commit ON users");
            api.database().update("DROP FUNCTION hold_profile_commit()");
        };
    }

    private Connection lock(UUID id) throws Exception {
        var connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.prepareStatement("SELECT id FROM users WHERE id = ? FOR UPDATE")) {
            statement.setObject(1, id);
            try (var row = statement.executeQuery()) { assertThat(row.next()).isTrue(); }
        }
        return connection;
    }

    private void awaitBlocked(Connection gate, int count) throws Exception {
        awaitBlocked(gate, count, System.nanoTime() + Duration.ofSeconds(2).toNanos());
    }

    private void awaitBlocked(Connection gate, int count, long deadline) throws Exception {
        int gatePid;
        try (var statement = gate.createStatement(); var row = statement.executeQuery("SELECT pg_backend_pid()")) {
            assertThat(row.next()).isTrue();
            gatePid = row.getInt(1);
        }
        // The second row-lock waiter may wait on the first waiter rather than directly on the gate.
        String waitingChain = """
                WITH RECURSIVE blocked(pid) AS (
                    SELECT pid FROM pg_stat_activity
                    WHERE datname = current_database() AND usename = current_user
                      AND ? = ANY(pg_blocking_pids(pid))
                    UNION
                    SELECT activity.pid FROM pg_stat_activity activity JOIN blocked
                      ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
                    WHERE activity.datname = current_database() AND activity.usename = current_user
                )
                SELECT count(*) FROM blocked
                """;
        while (System.nanoTime() < deadline) {
            long blocked = api.database().single(waitingChain, Long.class, gatePid);
            if (blocked >= count) return;
            Thread.sleep(10);
        }
        fail("Expected " + count + " PostgreSQL transactions blocked by the gate connection");
    }
}
