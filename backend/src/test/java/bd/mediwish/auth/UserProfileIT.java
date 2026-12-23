package bd.mediwish.auth;

import bd.mediwish.auth.AuthApi.User;
import bd.mediwish.user.ProfileService;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 11: the owner's profile over real HTTP and PostgreSQL. A restart is in SessionRestartIT. */
@Tag("integration")
@Tag("security")
@Tag("recovery")
@Tag("regression")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class UserProfileIT {
    private final AuthApi api;

    UserProfileIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach
    void logsOmitProfileAndCredentialValues(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void aSaveNormalizesTheFieldsAndMovesSignInToTheNewMobile() throws Exception {
        User user = api.registered();
        String token = api.signIn(user).accessToken();
        String name = api.track("Restart Profile Tester");
        String email = api.track("restart." + UUID.randomUUID() + "@example.test");
        String dob = api.track("1990-05-01");

        var empty = json(api.profileOf(token));
        assertThat(empty).containsOnlyKeys("username", "fullName", "mobile", "email", "dateOfBirth", "accountState",
                "version");
        assertThat(empty).containsEntry("username", user.username()).containsEntry("fullName", null)
                .containsEntry("mobile", user.mobile()).containsEntry("dateOfBirth", null)
                .containsEntry("accountState", "ACTIVE").containsEntry("version", 0);

        var saved = api.putProfile(token, api.profileEdit(user, 0, "  Restart   Profile Tester ", email.toUpperCase(), dob));
        assertThat(saved.statusCode()).isEqualTo(200);
        assertThat(json(saved)).containsEntry("fullName", name).containsEntry("email", email)
                .containsEntry("dateOfBirth", dob).containsEntry("version", 1);
        assertThat(json(api.profile(token))).containsOnlyKeys("username", "mobile", "email", "role")
                .containsEntry("role", "CUSTOMER")
                .containsEntry("email", email);

        String applied = api.newUser().mobile();
        var moved = api.putProfileWithPassword(token, 1, name, email, applied, dob, user.password());
        assertThat(moved.statusCode()).isEqualTo(200);
        assertThat(json(moved)).containsEntry("mobile", applied).containsEntry("version", 2);

        var after = api.profileOf(token);
        assertThat(after.statusCode()).as("the change keeps the current session").isEqualTo(200);
        assertThat(json(after)).containsEntry("fullName", name).containsEntry("email", email)
                .containsEntry("dateOfBirth", dob).containsEntry("mobile", applied)
                .containsEntry("username", user.username()).containsEntry("version", 2);
        assertThat(api.login(applied, user.password()).statusCode()).isEqualTo(200);
        assertError(api.login(user.mobile(), user.password()), 401, "AUTHENTICATION_FAILED");
    }

    @Test
    void normalizedRetriesAreNoOpsButDifferentStaleValuesAndClosingWritesAreRefused() throws Exception {
        User user = api.registered();
        String token = api.signIn(user).accessToken();
        var second = api.signIn(user);
        String name = api.track("Normalized Profile");
        String body = api.profileEdit(user, 0, name, null);
        assertThat(json(api.putProfile(token, body))).containsEntry("version", 1);
        // The retry sends the same email and mobile without a password, so no other session ends.
        assertThat(json(api.putProfile(token, api.profileEdit(user, 0, "  Normalized   Profile ", null))))
                .containsEntry("version", 1).containsEntry("mobile", user.mobile()).containsEntry("email", user.email());
        assertThat(api.profile(second.accessToken()).statusCode()).as("the second session still works").isEqualTo(200);
        assertThat(api.attemptLimits(user)).isEmpty();
        assertThat(api.database().single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                + "AND event_type IN ('MOBILE_CHANGED', 'EMAIL_CHANGED')", Long.class, api.userId(user))).isZero();
        assertError(api.putProfile(token, api.profileEdit(user, 0, "Different Name", null)),
                409, "STALE_UPDATE");
        var before = json(api.profileOf(token));
        api.accountState(user, "CLOSURE_REQUESTED");
        assertError(api.putProfile(token, body), 409, "ACCOUNT_CLOSING");
        assertError(api.putProfile(token, api.profileEdit(user, 1, name, "1899-12-31")),
                409, "ACCOUNT_CLOSING");
        assertError(api.putProfileWithPassword(token, 1, name, user.email(), api.newUser().mobile(), null,
                user.password()), 409, "ACCOUNT_CLOSING");
        before.put("accountState", "CLOSURE_REQUESTED");
        assertThat(json(api.profileOf(token))).isEqualTo(before);
    }

    /** R1: name, email and mobile saves leave every other table, the username and other Users untouched. */
    @Test
    void aSaveChangesOnlyItsOwnersProfileAndNoOtherTable() throws Exception {
        User user = api.registered();
        String token = api.signIn(user).accessToken();
        var seed = api.newAddress();
        // The saved address holds the mobile that the last save replaces.
        var own = new AuthApi.Address(seed.label(), seed.recipientName(), user.mobile(), seed.addressLine(),
                seed.city());
        assertThat(api.postAddress(token, AuthApi.addressBody(UUID.randomUUID(), own, true)).statusCode())
                .isEqualTo(201);
        var addressBook = json(api.addresses(token));

        User courier = api.registered();
        api.removeRole(courier, "CUSTOMER");
        api.grantRole(courier, "DELIVERY_PERSON");
        String courierToken = api.signIn(courier).accessToken();
        String courierName = api.track("Courier Private Profile");
        assertThat(api.putProfile(courierToken, api.profileEdit(courier, 0, courierName, api.track("1992-04-04")))
                .statusCode()).isEqualTo(200);
        String courierRow = userRow(courier);
        String[] written = {"users", "user_sessions", "user_session_refresh_tokens",
                "current_password_attempt_limits", "security_audit_events"};
        var others = api.tableHashes(written);

        String email = api.track("profile.regression." + UUID.randomUUID() + "@example.test");
        var saved = api.putProfile(token, api.profileEdit(user, 0, "Regression Profile", "1990-05-01"));
        assertThat(saved.statusCode()).isEqualTo(200);
        assertThat(json(saved)).containsEntry("fullName", "Regression Profile").containsEntry("version", 1);
        var renamed = api.putProfile(token, api.profileEdit(user, 1, "Regression Profile", email, "1990-05-01"));
        assertThat(renamed.statusCode()).isEqualTo(200);
        assertThat(json(renamed)).containsEntry("email", email).containsEntry("version", 2);
        String mobile = api.newUser().mobile();
        var moved = api.putProfileWithPassword(token, 2, "Regression Profile", email, mobile, "1990-05-01",
                user.password());
        assertThat(moved.statusCode()).isEqualTo(200);
        assertThat(json(moved)).containsEntry("mobile", mobile).containsEntry("version", 3);

        assertThat(api.tableHashes(written)).isEqualTo(others);
        assertThat(json(api.profileOf(token))).containsEntry("username", user.username());
        assertThat(json(api.addresses(token))).isEqualTo(addressBook);
        assertThat(userRow(courier)).as("the other User's row").isEqualTo(courierRow);
        // A query that names another User is ignored.
        String query = "/api/user/me/profile?userId=" + api.userId(courier) + "&username=" + courier.username();
        var headers = Map.of("Authorization", "Bearer " + token, "Content-Type", "application/json");
        assertThat(json(api.send("GET", query, headers, null))).containsEntry("username", user.username());
        var queried = api.send("PUT", query, headers, api.profileEdit(user, 3, "Query Probe", email, "1990-05-01"));
        assertThat(queried.statusCode()).isEqualTo(200);
        assertThat(json(queried)).containsEntry("username", user.username()).containsEntry("version", 4);
        assertThat(userRow(courier)).as("the other User's row after the query").isEqualTo(courierRow);
        var read = api.profileOf(courierToken);
        assertThat(read.statusCode()).isEqualTo(200);
        assertThat(json(read)).containsEntry("username", courier.username()).containsEntry("fullName", courierName);
        assertThat(api.putProfile(courierToken, api.profileEdit(courier, 1, courierName, null)).statusCode())
                .isEqualTo(200);
    }

    /** A digest of the whole row, so assertion diagnostics contain no personal data. */
    private String userRow(User user) throws Exception {
        return api.database().single("SELECT md5(u::text) FROM users u WHERE u.id = ?", String.class, api.userId(user));
    }

    @Test
    void theProfileReadUsesAtMostTwoPreparedStatements() throws Exception {
        User user = api.registered();
        String token = api.signIn(user).accessToken();
        assertThat(token).isNotBlank();
        var statistics = api.app().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        try {
            statistics.clear();
            var profile = api.app().bean(ProfileService.class).profile(api.userId(user));
            assertThat(profile.username()).isEqualTo(user.username());
            long readQueries = statistics.getPrepareStatementCount();
            assertThat(readQueries).as("profile service query count").isBetween(1L, 2L);
            statistics.clear();
            api.app().bean(ProfileService.class).update(api.userId(user), api.sessionId(user),
                    new bd.mediwish.user.ProfileEdit("Query Count Profile", user.email(), user.mobile(), null, 0L,
                            null));
            long saveQueries = statistics.getPrepareStatementCount();
            assertThat(saveQueries).as("save lock, roles and update").isBetween(2L, 6L);
        } finally {
            statistics.setStatisticsEnabled(false);
        }
    }
}
