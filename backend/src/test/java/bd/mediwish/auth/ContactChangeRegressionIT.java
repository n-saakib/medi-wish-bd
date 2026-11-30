package bd.mediwish.auth;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Regression and privacy coverage for email-less accounts and contact changes on the run-owned PostgreSQL schema. */
@Tag("integration")
@Tag("regression")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class ContactChangeRegressionIT {
    private final AuthApi api = AuthApi.start();

    @AfterAll
    void close() throws Exception {
        api.close();
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void registrationWithoutEmailStillSignsInAndReadsAnEmptyEmail() throws Exception {
        var user = api.register(api.newUserWithoutEmail());

        var session = api.signIn(user);
        var profile = api.profileOf(session.accessToken());

        assertThat(profile.statusCode()).isEqualTo(200);
        assertThat(json(profile)).containsEntry("email", null).containsEntry("mobile", user.mobile());
    }

    @Test
    void aClosingAccountCannotChangeItsContactsEvenWithTheRightPassword() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        api.accountState(user, "CLOSURE_REQUESTED");
        String email = api.track("closing." + UUID.randomUUID() + "@example.test");

        assertError(api.putProfileWithPassword(token, 0, null, email, user.mobile(), null, user.password()),
                409, "ACCOUNT_CLOSING");
        assertError(api.putProfileWithPassword(token, 0, null, user.email(), api.newUser().mobile(), null,
                user.password()), 409, "ACCOUNT_CLOSING");

        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ?",
                Long.class, api.userId(user))).isZero();
    }

    @Test
    void auditSessionAndAttemptRowsNeverContainPasswordsOrContactValues() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        api.signIn(user);
        String wrong = api.track("incorrect-" + UUID.randomUUID().toString().substring(0, 12));
        String email = api.track("privacy-change." + UUID.randomUUID() + "@example.test");
        String mobile = api.newUser().mobile();

        assertError(api.putProfileWithPassword(token, 0, null, email, user.mobile(), null, wrong),
                400, "CURRENT_PASSWORD_INVALID");
        assertThat(api.putProfileWithPassword(token, 0, null, email, user.mobile(), null, user.password())
                .statusCode()).isEqualTo(200);
        assertThat(api.putProfileWithPassword(token, 1, null, email, mobile, null, user.password())
                .statusCode()).isEqualTo(200);
        assertError(api.putProfileWithPassword(token, 2, null, user.email(), mobile, null, wrong),
                400, "CURRENT_PASSWORD_INVALID");

        assertThat(api.attemptLimits(user)).hasSize(1);
        assertProtectedRows(user, List.of(user.email(), email, user.mobile(), mobile, user.password(), wrong));
    }

    private void assertProtectedRows(AuthApi.User user, List<String> secrets) throws SQLException {
        UUID id = api.userId(user);
        String rows = api.database().single("SELECT coalesce(string_agg(value, '|'), '') FROM ("
                        + "SELECT s::text AS value FROM user_sessions s WHERE s.user_id = ? UNION ALL "
                        + "SELECT a::text FROM security_audit_events a WHERE a.subject_user_id = ? UNION ALL "
                        + "SELECT l::text FROM current_password_attempt_limits l WHERE l.user_id = ?) protected",
                String.class, id, id, id);
        assertThat(rows).isNotEmpty();
        assertOmits("audit/session/attempt rows", rows, secrets);
    }
}
