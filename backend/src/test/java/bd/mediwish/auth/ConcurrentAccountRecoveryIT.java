package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.auth.AccountRecoveryIT.audits;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Ticket 07 races. C-02 and C-03 release both requests together through {@link AuthApi#race}, three rounds each; C-01,
 * C-04 and C-05 queue both on the Customer's row lock in a fixed order, so the order the lock must handle always runs. The
 * code works once, a repeated command never issues a second code, one live code per Customer, and role changes or
 * sign-ins never outlive recovery.
 */
@Tag("integration")
@Tag("concurrency")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class ConcurrentAccountRecoveryIT {
    private final AuthApi api = AuthApi.start();
    private AuthApi.StaffSession admin;
    private AuthApi.StaffSession otherAdmin;
    @BeforeAll void admins() throws Exception {
        admin = api.signedInAdmin();
        otherAdmin = api.signedInAdmin();
    }
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void c_01_twoCompletionsWithTheRightCodeChangeThePasswordOnce() throws Exception {
        var customer = api.registered();
        String code = api.issueRecoveryCode(admin, customer);
        String first = api.newPassword(), second = api.newPassword();

        var responses = queuedOnUserRow(api.userId(customer),
                () -> api.completeAccountRecovery(customer.username(), code, first),
                () -> api.completeAccountRecovery(customer.username(), code, second));

        assertThat(responses.get(0).statusCode()).isEqualTo(204);
        assertError(responses.get(1), 400, "RECOVERY_CODE_INVALID");
        assertThat(api.login(customer.username(), first).statusCode()).isEqualTo(200);
        assertError(api.login(customer.username(), second), 401, "AUTHENTICATION_FAILED");
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isOne();
    }

    @RepeatedTest(3)
    void c_02_oneCommandIdSentTwiceIssuesOneCode() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        UUID commandId = UUID.randomUUID();
        String password = admin.user().password();

        var responses = AuthApi.race(
                () -> api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "VERIFIED", password),
                () -> api.recordRecoveryCheck(admin.token(), id, commandId, "VIDEO_CALL", "VERIFIED", password));

        assertThat(responses).allSatisfy(response -> assertThat(response.statusCode()).isEqualTo(200));
        var bodies = responses.stream().map(response -> json(response)).toList();
        assertThat(bodies).extracting(body -> body.get("replayed")).containsExactlyInAnyOrder(true, false);
        assertThat(bodies).filteredOn(body -> body.get("recoveryCode") != null).singleElement()
                .satisfies(body -> api.track((String) body.get("recoveryCode")));
        assertThat(bodies).extracting(body -> body.get("checkId")).containsOnly(bodies.getFirst().get("checkId"));
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isOne();
    }

    @RepeatedTest(3)
    void c_03_twoConfirmedChecksLeaveOnlyTheLaterCodeLive() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);

        var responses = AuthApi.race(
                () -> api.recordRecoveryCheck(admin.token(), id, UUID.randomUUID(), "VIDEO_CALL", "VERIFIED",
                        admin.user().password()),
                () -> api.recordRecoveryCheck(otherAdmin.token(), id, UUID.randomUUID(), "IN_PERSON", "VERIFIED",
                        otherAdmin.user().password()));

        assertThat(responses).allSatisfy(response -> assertThat(response.statusCode()).isEqualTo(200));
        var bodies = responses.stream().map(response -> json(response)).toList();
        bodies.forEach(body -> api.track((String) body.get("recoveryCode")));
        assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, id)).isEqualTo(2);
        UUID live = api.database().single("SELECT id FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NOT NULL", UUID.class, id);
        UUID later = api.database().single("SELECT id FROM account_recovery_checks WHERE target_user_id = ? "
                + "ORDER BY occurred_at DESC LIMIT 1", UUID.class, id);
        assertThat(live).isEqualTo(later);
        var earlier = bodies.stream().filter(body -> !body.get("checkId").equals(live.toString())).findFirst().orElseThrow();
        var latest = bodies.stream().filter(body -> body.get("checkId").equals(live.toString())).findFirst().orElseThrow();
        assertError(api.completeAccountRecovery(customer.username(), (String) earlier.get("recoveryCode"),
                api.newPassword()), 400, "RECOVERY_CODE_INVALID");
        assertThat(api.completeAccountRecovery(customer.username(), (String) latest.get("recoveryCode"), api.newPassword())
                .statusCode()).isEqualTo(204);
    }

    /** C-04 and X-08. */
    @Test
    void c_04_aRoleChangeQueuedBeforeCompletionLeavesNoRecoveredDeliveryPerson() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();

        var responses = queuedOnUserRow(id, () -> api.putRole(otherAdmin.token(), id, "DELIVERY_PERSON", 0),
                () -> api.completeAccountRecovery(customer.username(), code, password));

        assertThat(responses.get(0).statusCode()).isEqualTo(200);
        assertError(responses.get(1), 400, "RECOVERY_CODE_INVALID");
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, id))
                .isEqualTo("DELIVERY_PERSON");
        assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
        assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isZero();
        assertThat(json(api.recoveryOverview(admin.token(), id))).containsEntry("eligibility", "NOT_CUSTOMER");
        assertError(api.completeAccountRecovery(customer.username(), code, api.newPassword()), 400,
                "RECOVERY_CODE_INVALID");
        assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
    }

    /** A queued sign-in first tests the completion lock; the completion first tests the hash recheck. */
    @ParameterizedTest(name = "sign-in first: {0}")
    @ValueSource(booleans = {true, false})
    void c_05_anOldPasswordSignInQueuedWithCompletionEndsRevokedOrFails(boolean signInFirst) throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();
        Callable<HttpResponse<String>> complete = () -> api.completeAccountRecovery(customer.username(), code, password);
        Callable<HttpResponse<String>> signIn = () -> api.login(customer.username(), customer.password());

        var responses = signInFirst ? queuedOnUserRow(id, signIn, complete) : queuedOnUserRow(id, complete, signIn);

        assertThat(responses.get(signInFirst ? 1 : 0).statusCode()).isEqualTo(204);
        var oldSignIn = responses.get(signInFirst ? 0 : 1);
        if (signInFirst) {
            assertThat(oldSignIn.statusCode()).isEqualTo(200);
            var session = api.session(oldSignIn);
            assertError(api.profile(session.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(session.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        } else {
            assertError(oldSignIn, 401, "AUTHENTICATION_FAILED");
        }
        assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL",
                Long.class, id)).isZero();
        assertError(api.login(customer.username(), customer.password()), 401, "AUTHENTICATION_FAILED");
        assertThat(api.login(customer.username(), password).statusCode()).isEqualTo(200);
    }

    /**
     * Holds the User's row from a test connection, sends {@code first}, waits until it queues on a lock, sends
     * {@code second}, waits again, then releases. Both requests are then past Argon2 and take the row in that order.
     * Returns the responses in argument order.
     */
    private List<HttpResponse<String>> queuedOnUserRow(UUID userId, Callable<HttpResponse<String>> first,
                                                       Callable<HttpResponse<String>> second) throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor(); Connection holder = api.database().connect()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("SELECT 1 FROM users WHERE id = ? FOR UPDATE")) {
                lock.setObject(1, userId);
                lock.executeQuery().close();
            }
            Future<HttpResponse<String>> firstResponse = executor.submit(first);
            awaitLockWaiters(1);
            Future<HttpResponse<String>> secondResponse = executor.submit(second);
            awaitLockWaiters(2);
            holder.commit();
            return List.of(firstResponse.get(20, TimeUnit.SECONDS), secondResponse.get(20, TimeUnit.SECONDS));
        }
    }

    /** Polls from fresh connections: pg_stat_activity is a snapshot per transaction. */
    private void awaitLockWaiters(long count) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (api.database().single("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                + "AND usename = current_user AND wait_event_type = 'Lock'", Long.class) < count) {
            if (System.nanoTime() > deadline) fail("expected " + count + " request(s) waiting on the User row");
            Thread.sleep(10);
        }
    }
}
