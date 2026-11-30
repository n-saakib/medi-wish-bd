package bd.mediwish.auth;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Duration;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Email and mobile changes through PUT /api/user/me/profile on real PostgreSQL: the current password is confirmed
 * under a durable per-User attempt limit, the change is audited, and every other session of the User ends.
 */
@Tag("integration")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class ContactChangeIT {
    private final AuthApi api = AuthApi.start();
    @AfterAll void close() throws Exception { api.close(); }
    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @Test
    void aRefusedEmailChangeKeepsSessionsButASuccessEndsOnlyTheOtherSessions() throws Exception {
        var user = api.registered();
        var first = api.signIn(user);
        var second = api.signIn(user);
        String email = api.track("replacement." + UUID.randomUUID() + "@example.test");
        String wrongPassword = wrong();
        assertError(api.putProfileWithPassword(first.accessToken(), 0, "Must Not Save", email, user.mobile(), null,
                wrongPassword), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(json(api.profileOf(first.accessToken()))).containsEntry("email", user.email())
                .containsEntry("fullName", null).containsEntry("version", 0);
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(1);
        assertThat(audits(user, "CURRENT_PASSWORD_FAILED")).isOne();
        assertThat(api.profile(second.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.revoked(user, RevocationReason.EMAIL_CHANGED)).isZero();

        var changed = api.putProfileWithPassword(first.accessToken(), 0, null, email, user.mobile(), null,
                user.password());

        assertThat(changed.statusCode()).isEqualTo(200);
        assertThat(json(changed)).containsEntry("email", email).containsEntry("version", 1);
        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(audits(user, "EMAIL_CHANGED")).isOne();
        assertThat(audits(user, "MOBILE_CHANGED")).isZero();
        assertError(api.profile(second.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(second.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.revoked(user, RevocationReason.EMAIL_CHANGED)).isOne();
        assertThat(json(api.profileOf(first.accessToken()))).containsEntry("email", email);
        api.session(api.refresh(first.refreshToken()));
    }

    @Test
    void clearingTheEmailNeedsThePasswordAndIsAudited() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        assertError(api.putProfile(token, AuthApi.profileBody(0, null, null, user.mobile(), null)),
                400, "CURRENT_PASSWORD_INVALID");

        var cleared = api.putProfileWithPassword(token, 0, null, null, user.mobile(), null, user.password());

        assertThat(cleared.statusCode()).isEqualTo(200);
        assertThat(json(cleared)).containsEntry("email", null).containsEntry("version", 1);
        assertThat(audits(user, "EMAIL_CHANGED")).isOne();
        assertThat(json(api.profileOf(token))).containsEntry("email", null);
    }

    @Test
    void aMobileChangeWithThePasswordAppliesEndsOtherSessionsAndMovesSignIn() throws Exception {
        var user = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);
        String mobile = api.newUser().mobile();

        var changed = api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), mobile, null,
                user.password());

        assertThat(changed.statusCode()).isEqualTo(200);
        assertThat(json(changed)).containsOnlyKeys("username", "fullName", "mobile", "email", "dateOfBirth",
                        "accountState", "version")
                .containsEntry("mobile", mobile).containsEntry("username", user.username()).containsEntry("version", 1);
        var moved = new AuthApi.User(user.username(), mobile, user.email(), user.password());
        assertThat(audits(user, "MOBILE_CHANGED")).isOne();
        assertThat(audits(user, "EMAIL_CHANGED")).isZero();
        assertThat(api.revoked(moved, RevocationReason.MOBILE_CHANGED)).isOne();
        assertError(api.profile(other.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(other.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(json(api.profile(current.accessToken()))).containsEntry("mobile", mobile);
        api.session(api.refresh(current.refreshToken()));
        assertThat(api.login(mobile, user.password()).statusCode()).isEqualTo(200);
        assertError(api.login(user.mobile(), user.password()), 401, "AUTHENTICATION_FAILED");
        assertThat(api.attemptLimits(user)).isEmpty();
    }

    @Test
    void aWrongBlankOrMissingPasswordRefusesAMobileChangeAndCountsEachAttempt() throws Exception {
        var user = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);
        String mobile = api.newUser().mobile();

        assertError(api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), mobile, null, wrong()),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.putProfile(current.accessToken(), AuthApi.profileBody(0, null, user.email(), mobile, null, " ")),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.putProfile(current.accessToken(), AuthApi.profileBody(0, null, user.email(), mobile, null)),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), mobile, null, null),
                400, "INVALID_REQUEST");

        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(3);
        assertThat(audits(user, "CURRENT_PASSWORD_FAILED")).isEqualTo(3);
        assertThat(audits(user, "MOBILE_CHANGED")).isZero();
        assertThat(json(api.profileOf(current.accessToken()))).containsEntry("mobile", user.mobile())
                .containsEntry("version", 0);
        assertThat(api.profile(other.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.revoked(user, RevocationReason.MOBILE_CHANGED)).isZero();
        assertError(api.login(mobile, user.password()), 401, "AUTHENTICATION_FAILED");
    }

    @Test
    void aDuplicateMobileIsRefusedWithoutChangingEitherUser() throws Exception {
        var user = api.registered();
        var taken = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);

        assertError(api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), taken.mobile(), null,
                user.password()), 409, "DUPLICATE_USER");

        assertThat(json(api.profileOf(current.accessToken()))).containsEntry("mobile", user.mobile())
                .containsEntry("version", 0);
        assertThat(api.storedMobile(taken)).isEqualTo(taken.mobile());
        assertThat(api.profile(other.accessToken()).statusCode()).isEqualTo(200);
        assertThat(audits(user, "MOBILE_CHANGED")).isZero();
        assertThat(api.revoked(user, RevocationReason.MOBILE_CHANGED)).isZero();
    }

    @Test
    void anInvalidOrNonStringMobileIsRejectedBeforeThePasswordIsChecked() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        for (String mobile : new String[]{"12345", "0171234567x", "", "019123456789"}) {
            assertError(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, wrong()),
                    400, "INVALID_REQUEST");
        }
        assertError(api.putProfile(token, AuthApi.profileBody(0, null, user.email(), null, null, user.password())),
                400, "INVALID_REQUEST");
        assertError(api.putProfile(token, "{\"fullName\":null,\"email\":null,\"mobile\":1712345678,"
                + "\"dateOfBirth\":null,\"version\":0}"), 400, "INVALID_REQUEST");
        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(json(api.profileOf(token))).containsEntry("mobile", user.mobile()).containsEntry("version", 0);
    }

    @Test
    void aStaleMobileChangeIsRefusedBeforeThePasswordIsChecked() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        assertThat(api.putProfile(token, api.profileEdit(user, 0, "Newer Edit", null)).statusCode()).isEqualTo(200);
        String mobile = api.newUser().mobile();

        assertError(api.putProfileWithPassword(token, 0, "Newer Edit", user.email(), mobile, null, wrong()),
                409, "STALE_UPDATE");
        assertError(api.putProfileWithPassword(token, 0, "Newer Edit", user.email(), mobile, null, user.password()),
                409, "STALE_UPDATE");

        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(json(api.profileOf(token))).containsEntry("mobile", user.mobile()).containsEntry("version", 1);
        assertThat(audits(user, "MOBILE_CHANGED")).isZero();
    }

    @Test
    void anUnchangedMobileAndEmailNeedNoPasswordAndKeepOtherSessions() throws Exception {
        var user = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);

        var saved = api.putProfile(current.accessToken(),
                AuthApi.profileBody(0, "Name Only", user.email(), user.mobile(), "1990-01-02"));

        assertThat(saved.statusCode()).isEqualTo(200);
        assertThat(json(saved)).containsEntry("fullName", "Name Only").containsEntry("mobile", user.mobile())
                .containsEntry("version", 1);
        assertThat(api.profile(other.accessToken()).statusCode()).isEqualTo(200);
        assertThat(audits(user, "MOBILE_CHANGED") + audits(user, "EMAIL_CHANGED")).isZero();
        assertThat(api.attemptLimits(user)).isEmpty();
    }

    @Test
    void aCorrectPasswordOnADuplicateSaveKeepsPriorFailuresUntilAChangeCommits() throws Exception {
        var user = api.registered();
        var other = api.registered();
        var first = api.signIn(user);
        var second = api.signIn(user);
        String available = api.track("available." + UUID.randomUUID() + "@example.test");
        String wrong = wrong();
        for (int attempt = 0; attempt < 2; attempt++) {
            assertError(api.putProfileWithPassword(first.accessToken(), 0, null, available, user.mobile(), null, wrong),
                    400, "CURRENT_PASSWORD_INVALID");
        }
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(2);

        assertError(api.putProfileWithPassword(first.accessToken(), 0, null, other.email(), user.mobile(), null,
                user.password()), 409, "DUPLICATE_USER");

        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(2);
        assertThat(json(api.profileOf(first.accessToken()))).containsEntry("email", user.email())
                .containsEntry("version", 0);
        assertThat(api.profile(second.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.revoked(user, RevocationReason.EMAIL_CHANGED)).isZero();
        assertThat(audits(user, "EMAIL_CHANGED")).isZero();

        assertThat(api.putProfileWithPassword(first.accessToken(), 0, null, available, user.mobile(), null,
                user.password()).statusCode()).isEqualTo(200);
        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(api.profile(first.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.profile(second.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    @Test
    void fiveDurableWrongPasswordsBlockEvenTheRightPasswordUntilTheHourEnds() throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String mobile = api.newUser().mobile();
        String wrong = wrong();
        for (int attempt = 0; attempt < 5; attempt++) {
            assertError(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, wrong),
                    400, "CURRENT_PASSWORD_INVALID");
        }
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(5);
        assertError(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, user.password()),
                429, "TOO_MANY_ATTEMPTS");
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(5);
        assertThat(json(api.profileOf(token))).containsEntry("mobile", user.mobile()).containsEntry("version", 0);

        api.ageAttemptLimits(Duration.ofHours(1).plusSeconds(1));

        assertThat(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, user.password())
                .statusCode()).isEqualTo(200);
        assertThat(api.attemptLimits(user)).isEmpty();
    }

    private String wrong() {
        return api.track("incorrect-" + UUID.randomUUID().toString().substring(0, 12));
    }

    private long audits(AuthApi.User user, String type) throws Exception {
        return api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                + "AND event_type = ?", Long.class, api.userId(user), type);
    }
}
