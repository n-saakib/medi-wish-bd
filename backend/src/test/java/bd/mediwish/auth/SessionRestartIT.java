package bd.mediwish.auth;

import bd.mediwish.address.MovableAddressChangeCalendar;
import bd.mediwish.auth.AuthApi.Session;
import bd.mediwish.auth.AuthApi.StaffSession;
import bd.mediwish.auth.AuthApi.User;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.function.Executable;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.auth.AccountRecoveryIT.RESULT;
import static bd.mediwish.auth.AdminProfileIT.DETAIL;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Account state lives in PostgreSQL, so a restarted application honours it. One restart covers every kind of stored
 * state, each with its own User; this class owns its own context.
 */
@Tag("integration")
@Tag("recovery")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class SessionRestartIT {
    private final AuthApi api = AuthApi.start(MovableAddressChangeCalendar.class);

    @AfterAll
    void close() throws Exception {
        api.close();
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void storedAccountStateSurvivesARestart() throws Exception {
        fixTheAddressCalendar();
        StaffSession admin = api.signedInAdmin();

        // Sessions: one active, one logged out, one refreshed.
        User sessionUser = api.registered();
        Session active = api.signIn(sessionUser);
        Session loggedOut = api.signIn(sessionUser);
        assertThat(api.logout(loggedOut.refreshToken()).statusCode()).isEqualTo(204);
        Session consumed = api.signIn(sessionUser);
        Session rotated = api.session(api.refresh(consumed.refreshToken()));

        // Profile: saved, then the mobile changed.
        User owner = api.registered();
        String ownerToken = api.signIn(owner).accessToken();
        String name = api.track("Restart Profile Tester");
        String email = api.track("restart." + UUID.randomUUID() + "@example.test");
        String birthDate = api.track("1990-05-01");
        assertThat(api.putProfile(ownerToken, api.profileEdit(owner, 0, name, email, birthDate)).statusCode())
                .isEqualTo(200);
        String mobile = api.newUser().mobile();
        assertThat(api.putProfileWithPassword(ownerToken, 1, name, email, mobile, birthDate, owner.password())
                .statusCode()).isEqualTo(200);
        Map<String, Object> savedProfile = json(api.profileOf(ownerToken));

        // Addresses: two creates and one edit.
        User resident = api.registered();
        String residentToken = api.signIn(resident).accessToken();
        String firstCreate = AuthApi.addressBody(UUID.randomUUID(), api.newAddress(), false);
        UUID second = UUID.randomUUID();
        assertThat(api.postAddress(residentToken, firstCreate).statusCode()).isEqualTo(201);
        assertThat(api.postAddress(residentToken, AuthApi.addressBody(second, api.newAddress(), false)).statusCode())
                .isEqualTo(201);
        assertThat(api.putAddress(residentToken, second, AuthApi.addressEdit(api.newAddress(), false, 0)).statusCode())
                .isEqualTo(200);
        Map<String, Object> book = json(api.addresses(residentToken));
        var changeTimes = api.changeTimes(resident);

        // Recovery (I1-06): one confirmed check.
        User forgetful = api.registered();
        UUID forgetfulId = api.userId(forgetful);
        UUID commandId = UUID.randomUUID();
        var check = api.recordRecoveryCheck(admin.token(), forgetfulId, commandId, "IN_PERSON", "VERIFIED",
                admin.user().password());
        assertThat(check.statusCode()).isEqualTo(200);
        String code = api.track((String) json(check).get("recoveryCode"));

        // Admin audit: one profile read.
        UUID read = api.userId(api.registered());
        var profileRead = api.adminProfile(admin.token(), read);
        assertThat(profileRead.statusCode()).isEqualTo(200);
        String readRequest = profileRead.headers().firstValue("X-Request-ID").orElseThrow();
        String auditRow = auditRow(readRequest);

        // Role change with a lost answer: changed, then a fresh sign-in.
        User staff = api.registered();
        UUID staffId = api.userId(staff);
        Session beforeChange = api.signIn(staff);
        assertThat(api.putRole(admin.token(), staffId, "DELIVERY_PERSON", 0).statusCode()).isEqualTo(200);
        Session afterChange = api.signIn(staff);

        api.app().restart();
        fixTheAddressCalendar();

        assertAll("after the restart",
                group("sessions", () -> {
                    assertThat(api.profile(active.accessToken()).statusCode()).isEqualTo(200);
                    assertError(api.profile(loggedOut.accessToken()), 401, "AUTHENTICATION_REQUIRED");
                    assertError(api.refresh(loggedOut.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
                    assertThat(api.profile(rotated.accessToken()).statusCode()).isEqualTo(200);
                    assertError(api.refresh(consumed.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
                    assertThat(api.revoked(sessionUser, RevocationReason.REFRESH_REPLAY))
                            .as("the used cookie counts as a replay").isOne();
                    assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
                }),
                group("profile", () -> {
                    var durable = api.profileOf(ownerToken);
                    assertThat(durable.statusCode()).as("the change keeps the current session").isEqualTo(200);
                    assertThat(json(durable)).isEqualTo(savedProfile).containsEntry("fullName", name)
                            .containsEntry("email", email).containsEntry("dateOfBirth", birthDate)
                            .containsEntry("mobile", mobile).containsEntry("username", owner.username())
                            .containsEntry("version", 2);
                    assertThat(api.login(mobile, owner.password()).statusCode()).isEqualTo(200);
                    assertError(api.login(owner.mobile(), owner.password()), 401, "AUTHENTICATION_FAILED");
                }),
                group("addresses", () -> {
                    assertThat(json(api.addresses(residentToken))).as("rows, versions and allowance").isEqualTo(book);
                    assertThat(api.changeTimes(resident)).isEqualTo(changeTimes);
                    assertThat(api.postAddress(residentToken, firstCreate).statusCode())
                            .as("the first create sent again").isEqualTo(200);
                    assertThat(json(api.addresses(residentToken))).isEqualTo(book);
                    assertThat(api.changeRows(resident)).isEqualTo(3);
                }),
                group("recovery", () -> {
                    String token = api.signIn(admin.user()).accessToken();
                    var replay = api.recordRecoveryCheck(token, forgetfulId, commandId, "IN_PERSON", "VERIFIED",
                            admin.user().password());
                    assertThat(replay.statusCode()).isEqualTo(200);
                    assertThat(json(replay)).containsOnlyKeys(RESULT).containsEntry("replayed", true)
                            .containsEntry("recoveryCode", null).containsEntry("codeExpiresAt", null)
                            .containsEntry("checkId", json(check).get("checkId"))
                            .containsEntry("recordedAt", json(check).get("recordedAt"));
                    assertThat(api.database().single("SELECT count(*) FROM account_recovery_checks "
                            + "WHERE command_id = ?", Long.class, commandId)).isOne();
                    String password = api.newPassword();
                    assertThat(api.completeAccountRecovery(forgetful.username(), code, password).statusCode())
                            .as("the code issued before the restart").isEqualTo(204);
                    api.signIn(new User(forgetful.username(), forgetful.mobile(), forgetful.email(), password));
                }),
                group("admin audit", () -> {
                    var again = api.adminProfile(admin.token(), read);
                    assertThat(again.statusCode()).isEqualTo(200);
                    assertThat(json(again)).containsOnlyKeys(DETAIL).isEqualTo(json(profileRead));
                    assertThat(auditRow(readRequest)).as("the earlier audit row").isEqualTo(auditRow);
                    assertThat(api.database().query("SELECT request_id::text FROM admin_profile_access_events "
                            + "WHERE subject_user_id = ?", row -> row.getString(1), read))
                            .as("the new read adds one row")
                            .containsExactlyInAnyOrder(readRequest,
                                    again.headers().firstValue("X-Request-ID").orElseThrow());
                }),
                group("role change", () -> {
                    String token = api.signIn(admin.user()).accessToken();
                    var retry = api.putRole(token, staffId, "DELIVERY_PERSON", 0);
                    assertThat(retry.statusCode()).as("the same command again").isEqualTo(200);
                    assertThat(((Number) json(retry).get("rolesVersion")).longValue()).isEqualTo(1);
                    assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ?",
                            Long.class, staffId)).isOne();
                    assertThat(api.profile(afterChange.accessToken()).statusCode()).as("the newer session").isEqualTo(200);
                    assertError(api.profile(beforeChange.accessToken()), 401, "AUTHENTICATION_REQUIRED");
                    assertError(api.refresh(beforeChange.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
                    assertError(api.putRole(token, staffId, "MODERATOR", 0), 409, "STALE_UPDATE");
                    assertThat(api.profile(afterChange.accessToken()).statusCode()).isEqualTo(200);
                }));
    }

    /** A restart builds a new calendar bean, so the fixed instant is set on each run. */
    private void fixTheAddressCalendar() {
        api.app().bean(MovableAddressChangeCalendar.Calendar.class).set(AddressChangeLimitIT.FIXED);
    }

    private String auditRow(String requestId) throws Exception {
        List<String> rows = api.database().query("SELECT e::text FROM admin_profile_access_events e "
                + "WHERE request_id::text = ?", row -> row.getString(1), requestId);
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    /** Names the group in a failure, so one broken kind of state is told apart from another. */
    private static Executable group(String name, Executable checks) {
        return () -> {
            try {
                checks.execute();
            } catch (AssertionError failure) {
                throw new AssertionError(name + ": " + failure.getMessage(), failure);
            }
        };
    }
}
