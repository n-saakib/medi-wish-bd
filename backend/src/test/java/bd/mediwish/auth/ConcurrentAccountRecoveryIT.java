package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.UUID;

import static bd.mediwish.auth.AccountRecoveryIT.audits;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Ticket 07 races released together through {@link AuthApi#race}, three rounds each: the code works once, a repeated
 * command never issues a second code, one live code per Customer, and role changes or sign-ins never outlive recovery.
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

    @RepeatedTest(3)
    void c_01_twoCompletionsWithTheRightCodeChangeThePasswordOnce() throws Exception {
        var customer = api.registered();
        String code = api.issueRecoveryCode(admin, customer);
        String first = api.newPassword(), second = api.newPassword();

        var responses = AuthApi.race(() -> api.completeAccountRecovery(customer.username(), code, first),
                () -> api.completeAccountRecovery(customer.username(), code, second));

        assertThat(responses).extracting(response -> response.statusCode()).containsExactlyInAnyOrder(204, 400);
        var loser = responses.get(0).statusCode() == 400 ? responses.get(0) : responses.get(1);
        assertError(loser, 400, "RECOVERY_CODE_INVALID");
        String winner = responses.get(0).statusCode() == 204 ? first : second;
        String other = winner.equals(first) ? second : first;
        assertThat(api.login(customer.username(), winner).statusCode()).isEqualTo(200);
        assertError(api.login(customer.username(), other), 401, "AUTHENTICATION_FAILED");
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

    @RepeatedTest(3)
    void c_04_aRoleChangeRacingCompletionNeverLeavesARecoveredDeliveryPerson() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();

        var responses = AuthApi.race(() -> api.completeAccountRecovery(customer.username(), code, password),
                () -> api.putRole(otherAdmin.token(), id, "DELIVERY_PERSON", 0));

        assertThat(responses.get(1).statusCode()).isEqualTo(200);
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, id))
                .isEqualTo("DELIVERY_PERSON");
        if (responses.get(0).statusCode() == 204) {
            var completed = api.database().single("SELECT completed_at FROM account_recovery_checks WHERE "
                    + "target_user_id = ?", java.time.OffsetDateTime.class, id);
            var promoted = api.database().single("SELECT occurred_at FROM user_role_changes WHERE target_user_id = ?",
                    java.time.OffsetDateTime.class, id);
            assertThat(completed).as("recovered as a Customer, then promoted").isBeforeOrEqualTo(promoted);
            assertThat(api.login(customer.username(), password).statusCode()).isEqualTo(200);
        } else {
            assertError(responses.get(0), 400, "RECOVERY_CODE_INVALID");
            assertThat(api.login(customer.username(), customer.password()).statusCode()).isEqualTo(200);
            assertThat(audits(api, customer, "ACCOUNT_RECOVERY_COMPLETED")).isZero();
        }
    }

    @RepeatedTest(3)
    void c_05_anOldPasswordSignInRacingCompletionEndsRevokedOrFails() throws Exception {
        var customer = api.registered();
        UUID id = api.userId(customer);
        String code = api.issueRecoveryCode(admin, customer);
        String password = api.newPassword();

        var responses = AuthApi.race(() -> api.completeAccountRecovery(customer.username(), code, password),
                () -> api.login(customer.username(), customer.password()));

        assertThat(responses.get(0).statusCode()).isEqualTo(204);
        var signIn = responses.get(1);
        if (signIn.statusCode() == 200) {
            var session = api.session(signIn);
            assertError(api.profile(session.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(session.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        } else {
            assertError(signIn, 401, "AUTHENTICATION_FAILED");
        }
        assertThat(api.database().single("SELECT count(*) FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL",
                Long.class, id)).isZero();
        assertError(api.login(customer.username(), customer.password()), 401, "AUTHENTICATION_FAILED");
        assertThat(api.login(customer.username(), password).statusCode()).isEqualTo(200);
    }
}
