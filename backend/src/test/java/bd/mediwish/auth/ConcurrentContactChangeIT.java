package bd.mediwish.auth;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;

/** Deterministic PostgreSQL lock races prove contact changes and their password attempt limit serialize per User. */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
@Tag("integration")
@Tag("recovery")
@Tag("security")
class ConcurrentContactChangeIT {
    private final AuthApi api = AuthApi.start();

    @AfterAll void close() throws Exception { api.close(); }

    @AfterEach void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void refreshThatFinishesWhileEmailChangeWaitsIsRevokedByTheCommittedChange() throws Exception {
        var user = api.registered();
        var changingSession = api.signIn(user);
        var refreshingSession = api.signIn(user);
        String replacementEmail = api.track("refresh-race." + UUID.randomUUID() + "@example.test");
        HttpResponse<String> change;
        HttpResponse<String> refresh;

        try (var gate = lockUser(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var changeFuture = workers.submit(() -> api.putProfileWithPassword(changingSession.accessToken(), 0,
                    null, replacementEmail, user.mobile(), null, user.password()));
            try {
                awaitBlocked(gate, 1);
                // Refresh does not lock the User row. Let it rotate S2 while the email change is definitely in flight.
                refresh = api.refresh(refreshingSession.refreshToken());
            } finally {
                gate.commit();
            }
            change = changeFuture.get(15, TimeUnit.SECONDS);
        }

        assertThat(change.statusCode()).isEqualTo(200);
        assertThat(json(change)).containsEntry("email", replacementEmail);
        var rotated = api.session(refresh);
        assertThat(api.profile(changingSession.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.profile(refreshingSession.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(refreshingSession.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.revoked(user, RevocationReason.EMAIL_CHANGED)).isOne();
    }

    @Test
    void refreshThatFinishesWhileMobileChangeWaitsIsRevokedByTheCommittedChange() throws Exception {
        var user = api.registered();
        var changingSession = api.signIn(user);
        var refreshingSession = api.signIn(user);
        String mobile = api.newUser().mobile();
        HttpResponse<String> change;
        HttpResponse<String> refresh;

        try (var gate = lockUser(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var changeFuture = workers.submit(() -> api.putProfileWithPassword(changingSession.accessToken(), 0,
                    null, user.email(), mobile, null, user.password()));
            try {
                awaitBlocked(gate, 1);
                refresh = api.refresh(refreshingSession.refreshToken());
            } finally {
                gate.commit();
            }
            change = changeFuture.get(15, TimeUnit.SECONDS);
        }

        assertThat(change.statusCode()).isEqualTo(200);
        assertThat(json(change)).containsEntry("mobile", mobile);
        var rotated = api.session(refresh);
        assertThat(api.profile(changingSession.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        var moved = new AuthApi.User(user.username(), mobile, user.email(), user.password());
        assertThat(api.revoked(moved, RevocationReason.MOBILE_CHANGED)).isOne();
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

        try (var gate = lockUser(api.userId(user)); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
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

    private Connection lockUser(UUID userId) throws SQLException {
        Connection connection = api.database().connect();
        connection.setAutoCommit(false);
        try (var statement = connection.prepareStatement("SELECT id FROM users WHERE id = ? FOR UPDATE")) {
            statement.setObject(1, userId);
            try (var row = statement.executeQuery()) {
                if (!row.next()) throw new AssertionError("The User fixture is missing");
            }
        }
        return connection;
    }

    /** Counts the blocked dependency chain, including a second request waiting behind the first request's lock. */
    private void awaitBlocked(Connection gate, int expected) throws Exception {
        int gatePid;
        try (var statement = gate.createStatement(); var row = statement.executeQuery("SELECT pg_backend_pid()")) {
            if (!row.next()) throw new AssertionError("Could not identify the PostgreSQL gate connection");
            gatePid = row.getInt(1);
        }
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
                SELECT count(DISTINCT blocked.pid) FROM blocked
                JOIN pg_locks waiting_lock ON waiting_lock.pid = blocked.pid AND NOT waiting_lock.granted
                """;
        long deadline = System.nanoTime() + Duration.ofSeconds(3).toNanos();
        long blocked = 0;
        try (var observation = api.database().connect(); var statement = observation.prepareStatement(waitingChain)) {
            statement.setInt(1, gatePid);
            while (System.nanoTime() < deadline) {
                try (var row = statement.executeQuery()) {
                    if (!row.next()) throw new AssertionError("PostgreSQL returned no lock-wait observation");
                    blocked = row.getLong(1);
                }
                if (blocked >= expected) return;
                Thread.yield();
            }
        }
        fail("Expected " + expected + " PostgreSQL transactions blocked by the User-row gate but saw " + blocked);
    }

    private long eventCount(AuthApi.User user, String type) throws SQLException {
        return api.database().single("SELECT count(*) FROM security_audit_events "
                + "WHERE subject_user_id = ? AND event_type = ?", Long.class, api.userId(user), type);
    }
}
