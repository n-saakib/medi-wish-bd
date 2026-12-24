package bd.mediwish.auth;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.*;

/**
 * Email and mobile changes through PUT /api/user/me/profile on real PostgreSQL: the current password is confirmed
 * under a durable per-User attempt limit, the change is audited, and every other session of the User ends.
 */
@Tag("integration")
@Tag("security")
@Tag("regression")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class ContactChangeIT {
    private final AuthApi api;

    ContactChangeIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach void logsOmitSecrets(CapturedOutput output) { api.assertLogsOmitSecrets(output); }

    @ParameterizedTest
    @ValueSource(strings = {"new email", "new mobile", "email cleared"})
    void aContactChangeWithThePasswordAppliesAndEndsOnlyTheOtherSessions(String change) throws Exception {
        var user = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);
        boolean movesMobile = change.equals("new mobile");
        String email = switch (change) {
            case "new email" -> api.track("replacement." + UUID.randomUUID() + "@example.test");
            case "email cleared" -> null;
            default -> user.email();
        };
        String mobile = movesMobile ? api.newUser().mobile() : user.mobile();
        String audited = movesMobile ? "MOBILE_CHANGED" : "EMAIL_CHANGED";

        var changed = api.putProfileWithPassword(current.accessToken(), 0, null, email, mobile, null, user.password());

        assertThat(changed.statusCode()).isEqualTo(200);
        assertThat(json(changed)).containsOnlyKeys("username", "fullName", "mobile", "email", "dateOfBirth",
                        "accountState", "version")
                .containsEntry("email", email).containsEntry("mobile", mobile)
                .containsEntry("username", user.username()).containsEntry("version", 1);
        var moved = new AuthApi.User(user.username(), mobile, email, user.password());
        assertThat(audits(user, audited)).isOne();
        assertThat(audits(user, movesMobile ? "EMAIL_CHANGED" : "MOBILE_CHANGED")).isZero();
        assertThat(api.revoked(moved, movesMobile ? RevocationReason.MOBILE_CHANGED : RevocationReason.EMAIL_CHANGED))
                .isOne();
        assertError(api.profile(other.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(other.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(json(api.profileOf(current.accessToken()))).containsEntry("email", email)
                .containsEntry("mobile", mobile);
        api.session(api.refresh(current.refreshToken()));
        assertThat(api.attemptLimits(user)).isEmpty();
        if (movesMobile) {
            assertThat(api.login(mobile, user.password()).statusCode()).isEqualTo(200);
            assertError(api.login(user.mobile(), user.password()), 401, "AUTHENTICATION_FAILED");
        }
        if (change.equals("new email")) {
            assertThat(api.login(email.toUpperCase(), user.password()).statusCode()).isEqualTo(200);
            assertError(api.login(user.email(), user.password()), 401, "AUTHENTICATION_FAILED");
        }
        assertProtectedRows(user, java.util.stream.Stream.of(user.email(), email, user.mobile(), mobile,
                user.password()).filter(java.util.Objects::nonNull).toList());
    }

    @Test
    void aWrongBlankOrMissingPasswordRefusesAContactChangeAndCountsEachAttempt() throws Exception {
        var user = api.registered();
        var current = api.signIn(user);
        var other = api.signIn(user);
        String mobile = api.newUser().mobile();
        String wrong = wrong();

        assertError(api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), mobile, null, wrong),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.putProfile(current.accessToken(), AuthApi.profileBody(0, null, user.email(), mobile, null, " ")),
                400, "CURRENT_PASSWORD_INVALID");
        // Clearing the email is a contact change and needs the password too.
        assertError(api.putProfile(current.accessToken(), AuthApi.profileBody(0, null, null, user.mobile(), null)),
                400, "CURRENT_PASSWORD_INVALID");
        assertError(api.putProfileWithPassword(current.accessToken(), 0, null, user.email(), mobile, null, null),
                400, "INVALID_REQUEST");

        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(3);
        assertThat(audits(user, "CURRENT_PASSWORD_FAILED")).isEqualTo(3);
        assertThat(audits(user, "MOBILE_CHANGED") + audits(user, "EMAIL_CHANGED")).isZero();
        assertThat(json(api.profileOf(current.accessToken()))).containsEntry("mobile", user.mobile())
                .containsEntry("email", user.email()).containsEntry("version", 0);
        assertThat(api.profile(other.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.revoked(user, RevocationReason.MOBILE_CHANGED)
                + api.revoked(user, RevocationReason.EMAIL_CHANGED)).isZero();
        assertError(api.login(mobile, user.password()), 401, "AUTHENTICATION_FAILED");
        // The rows of the counted attempts hold neither the attempted password nor a contact value.
        assertProtectedRows(user, List.of(user.email(), user.mobile(), mobile, user.password(), wrong));
    }

    @ParameterizedTest
    @ValueSource(strings = {"invalid mobile", "number instead of text", "stale version", "closing account"})
    void anInvalidStaleOrClosingChangeIsRefusedBeforeThePasswordIsChecked(String refusal) throws Exception {
        var user = api.registered();
        String token = api.signIn(user).accessToken();
        String mobile = api.newUser().mobile();
        long version = 0;
        switch (refusal) {
            case "invalid mobile" -> {
                for (String invalid : new String[]{"12345", "0171234567x", "", "019123456789", null}) {
                    assertError(api.putProfileWithPassword(token, 0, null, user.email(), invalid, null, wrong()),
                            400, "INVALID_REQUEST");
                }
            }
            case "number instead of text" -> assertError(api.putProfile(token, "{\"fullName\":null,\"email\":null,"
                    + "\"mobile\":1712345678,\"dateOfBirth\":null,\"version\":0,\"currentPassword\":\"" + wrong()
                    + "\"}"), 400, "INVALID_REQUEST");
            case "stale version" -> {
                assertThat(api.putProfile(token, api.profileEdit(user, 0, "Newer Edit", null)).statusCode())
                        .isEqualTo(200);
                version = 1;
                assertError(api.putProfileWithPassword(token, 0, "Newer Edit", user.email(), mobile, null, wrong()),
                        409, "STALE_UPDATE");
                assertError(api.putProfileWithPassword(token, 0, "Newer Edit", user.email(), mobile, null,
                        user.password()), 409, "STALE_UPDATE");
            }
            case "closing account" -> {
                api.accountState(user, "CLOSURE_REQUESTED");
                String email = api.track("closing." + UUID.randomUUID() + "@example.test");
                for (String password : List.of(wrong(), user.password())) {
                    assertError(api.putProfileWithPassword(token, 0, null, email, user.mobile(), null, password),
                            409, "ACCOUNT_CLOSING");
                    assertError(api.putProfileWithPassword(token, 0, null, user.email(), mobile, null, password),
                            409, "ACCOUNT_CLOSING");
                }
            }
            default -> throw new IllegalArgumentException("Unknown refusal");
        }

        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ?",
                Long.class, api.userId(user))).isZero();
        assertThat(json(api.profileOf(token))).containsEntry("mobile", user.mobile())
                .containsEntry("email", user.email()).containsEntry("version", (int) version);
    }

    @Test
    void aCorrectPasswordOnADuplicateSaveKeepsPriorFailuresUntilAChangeCommits() throws Exception {
        var user = api.registered();
        var taken = api.registered();
        var first = api.signIn(user);
        var second = api.signIn(user);
        String available = api.track("available." + UUID.randomUUID() + "@example.test");
        String wrong = wrong();
        for (int attempt = 0; attempt < 2; attempt++) {
            assertError(api.putProfileWithPassword(first.accessToken(), 0, null, available, user.mobile(), null, wrong),
                    400, "CURRENT_PASSWORD_INVALID");
        }
        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(2);

        assertError(api.putProfileWithPassword(first.accessToken(), 0, null, user.email(), taken.mobile(), null,
                user.password()), 409, "DUPLICATE_USER");

        assertThat(api.attemptLimits(user)).extracting(AuthApi.AttemptLimit::attempts).containsExactly(2);
        assertThat(json(api.profileOf(first.accessToken()))).containsEntry("mobile", user.mobile())
                .containsEntry("version", 0);
        assertThat(api.storedMobile(taken)).isEqualTo(taken.mobile());
        assertThat(api.profile(second.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.revoked(user, RevocationReason.MOBILE_CHANGED)).isZero();
        assertThat(audits(user, "MOBILE_CHANGED")).isZero();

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
