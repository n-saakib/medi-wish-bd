package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.*;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.*;

/** Real blocked transactions prove serialization and unique-constraint rollback, rather than lucky scheduling. */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@Tag("integration")
@Tag("recovery")
class ConcurrentProfileIT {
    private final AuthApi api = AuthApi.start();
    @AfterAll void close() throws Exception { api.close(); }

    @Test
    void differentEditsFromOneVersionSerializeToOneSaveAndOneStaleResponse() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String firstBody = api.profileEdit(user, 0, "First Edit", null);
        String secondBody = api.profileEdit(user, 0, "Second Edit", null);
        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> api.putProfile(token, firstBody));
            var second = workers.submit(() -> api.putProfile(token, secondBody));
            awaitBlocked(gate, 2);
            gate.commit();
            var responses = java.util.List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
            assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
            assertError(responses.stream().filter(r -> r.statusCode() == 409).findFirst().orElseThrow(), 409, "STALE_UPDATE");
            assertThat(json(api.profileOf(token))).containsEntry("version", 1);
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

    @Test
    void twoBlockedMobileChangesFromOneVersionApplyOnlyOne() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String firstNumber = api.newUser().mobile(), secondNumber = api.newUser().mobile();
        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> api.putProfileWithPassword(token, 0, null, user.email(), firstNumber, null,
                    user.password()));
            var second = workers.submit(() -> api.putProfileWithPassword(token, 0, null, user.email(), secondNumber, null,
                    user.password()));
            awaitBlocked(gate, 2);
            gate.commit();
            var responses = java.util.List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
            assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
            assertError(responses.stream().filter(r -> r.statusCode() == 409).findFirst().orElseThrow(), 409, "STALE_UPDATE");
            var profile = json(api.profileOf(token));
            assertThat(profile).containsEntry("version", 1);
            assertThat(profile.get("mobile")).isIn(firstNumber, secondNumber);
        }
    }

    @Test
    void anUncommittedEmailCollisionHitsTheDatabaseFallbackAndRollsBackTheWholeEdit() throws Exception {
        var first = api.registered();
        var other = api.registered();
        String token = api.signIn(first).accessToken();
        String email = "racing." + UUID.randomUUID() + "@example.test";
        try (var claimant = api.database().connect(); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            claimant.setAutoCommit(false);
            try (var statement = claimant.prepareStatement("UPDATE users SET email = ? WHERE id = ?")) {
                statement.setString(1, email); statement.setObject(2, api.userId(other)); statement.executeUpdate();
            }
            var save = workers.submit(() -> api.putProfile(token, api.profileEdit(first, 0, "Must Roll Back", email, null)));
            awaitBlocked(claimant, 1);
            claimant.commit();
            assertError(save.get(10, TimeUnit.SECONDS), 409, "DUPLICATE_USER");
            assertThat(json(api.profileOf(token))).containsEntry("fullName", null).containsEntry("email", first.email())
                    .containsEntry("version", 0);
        }
    }

    @Test
    void anUncommittedMobileCollisionHitsTheDatabaseFallbackAndRollsBackTheWholeEdit() throws Exception {
        var user = api.registered();
        var other = api.registered();
        String token = api.signIn(user).accessToken();
        String mobile = api.newUser().mobile();
        try (var claimant = api.database().connect(); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            claimant.setAutoCommit(false);
            try (var statement = claimant.prepareStatement("UPDATE users SET mobile = ? WHERE id = ?")) {
                statement.setString(1, mobile); statement.setObject(2, api.userId(other)); statement.executeUpdate();
            }
            var save = workers.submit(() -> api.putProfileWithPassword(token, 0, "Must Roll Back", user.email(), mobile,
                    null, user.password()));
            awaitBlocked(claimant, 1);
            claimant.commit();
            assertError(save.get(10, TimeUnit.SECONDS), 409, "DUPLICATE_USER");
            assertThat(json(api.profileOf(token))).containsEntry("fullName", null).containsEntry("mobile", user.mobile())
                    .containsEntry("version", 0);
            assertThat(api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                    + "AND event_type = 'MOBILE_CHANGED'", Long.class, api.userId(user))).isZero();
        }
    }

    @Test
    void onlyOneOfTwoUsersRacingForTheSameMobileGetsIt() throws Exception {
        var first = api.registered(); var second = api.registered();
        String firstToken = api.signIn(first).accessToken(), secondToken = api.signIn(second).accessToken();
        String shared = api.newUser().mobile();
        var responses = AuthApi.race(
                () -> api.putProfileWithPassword(firstToken, 0, null, first.email(), shared, null, first.password()),
                () -> api.putProfileWithPassword(secondToken, 0, null, second.email(), shared, null, second.password()));
        assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(responses.stream().filter(r -> r.statusCode() == 409).findFirst().orElseThrow(), 409, "DUPLICATE_USER");
        var profiles = java.util.List.of(json(api.profileOf(firstToken)), json(api.profileOf(secondToken)));
        assertThat(profiles.stream().filter(p -> shared.equals(p.get("mobile"))).count()).isOne();
    }

    @Test
    void aClosureCommittedWhileAnEditWaitsPreventsTheWrite() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        try (var gate = lock(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            try (var statement = gate.prepareStatement("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?")) {
                statement.setObject(1, api.userId(user)); statement.executeUpdate();
            }
            String body = api.profileEdit(user, 0, "Blocked Edit", null);
            var save = workers.submit(() -> api.putProfile(token, body));
            awaitBlocked(gate, 1);
            gate.commit();
            assertError(save.get(10, TimeUnit.SECONDS), 409, "ACCOUNT_CLOSING");
            assertThat(json(api.profileOf(token))).containsEntry("fullName", null).containsEntry("version", 0);
        }
    }

    @Test
    void aClosureWaitingForAProfileCommitAppliesAfterTheSavedEdit() throws Exception {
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
