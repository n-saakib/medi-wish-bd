package bd.mediwish.auth;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** The real role command joins registration, sessions and the customer/staff hierarchy. */
@Tag("integration")
@Tag("security")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class StaffRoleIT {
    private final AuthApi api;
    StaffRoleIT(AuthApi api) { this.api = api; }

    @Test
    void theSessionUserReportsTheRoleLoadedOnEveryRequestAndRefresh() throws Exception {
        var user = api.registered();
        var session = api.signIn(user);
        assertThat(session.user()).isEqualTo(user.profile("CUSTOMER"));
        String refreshToken = session.refreshToken();
        // A direct assignment revokes nothing, so the same access token shows that the role is read per request.
        for (String role : List.of("DELIVERY_PERSON", "MODERATOR", "ADMIN", "CUSTOMER")) {
            api.grantRole(user, role);
            assertThat(json(api.profile(session.accessToken()))).isEqualTo(user.profile(role));
            var refreshed = api.session(api.refresh(refreshToken));
            assertThat(refreshed.user()).isEqualTo(user.profile(role));
            refreshToken = refreshed.refreshToken();
        }
    }

    @Test
    void promotionRevokesBothDevicesAndAFreshPasswordSignInCarriesTheNewRole(CapturedOutput output)
            throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        var first = api.signIn(customer);
        var second = api.signIn(customer);

        var changed = api.putRole(admin.token(), id, "MODERATOR", 0);
        assertThat(changed.statusCode()).isEqualTo(200);
        assertDetail(json(changed), id, customer.username(), "MODERATOR", 1L);
        assertThat(api.database().query("SELECT role FROM user_roles WHERE user_id = ?",
                row -> row.getString(1), id)).containsExactly("MODERATOR");
        for (var old : List.of(first, second)) {
            assertError(api.profile(old.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(old.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        }
        assertThat(api.revoked(customer, RevocationReason.ROLE_CHANGED)).isEqualTo(2);
        var moderator = api.signIn(customer);
        assertThat(moderator.user()).isEqualTo(customer.profile("MODERATOR"));
        assertThat(json(api.profile(moderator.accessToken()))).isEqualTo(customer.profile("MODERATOR"));
        assertThat(json(api.staffMe(moderator.accessToken())))
                .isEqualTo(Map.of("username", customer.username(), "roles", List.of("MODERATOR"), "superAdmin", false));
        assertThat(api.profile(moderator.accessToken()).statusCode()).isEqualTo(200);

        assertThat(api.putRole(admin.token(), id, "CUSTOMER", 1).statusCode()).isEqualTo(200);
        assertError(api.profile(moderator.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        var demoted = api.signIn(customer);
        assertThat(demoted.user()).containsEntry("role", "CUSTOMER");
        assertThat(json(api.profile(demoted.accessToken()))).containsEntry("role", "CUSTOMER");
        assertError(api.staffMe(demoted.accessToken()), 403, "ACCESS_DENIED");
        assertThat(api.putRole(admin.token(), id, "MODERATOR", 2).statusCode()).isEqualTo(200);
        assertError(api.staffMe(demoted.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        var repromoted = api.signIn(customer);
        assertThat(api.session(api.refresh(repromoted.refreshToken())).user()).containsEntry("role", "MODERATOR");
        assertThat(json(api.staffMe(repromoted.accessToken())))
                .isEqualTo(Map.of("username", customer.username(), "roles", List.of("MODERATOR"), "superAdmin", false));
        assertThat(api.database().query("SELECT old_role || '->' || new_role FROM user_role_changes "
                + "WHERE target_user_id = ? ORDER BY occurred_at", row -> row.getString(1), id))
                .containsExactly("CUSTOMER->MODERATOR", "MODERATOR->CUSTOMER", "CUSTOMER->MODERATOR");
        assertThat(api.database().single("SELECT count(*) FROM user_role_changes WHERE target_user_id = ? "
                + "AND actor_user_id = ? AND request_id IS NOT NULL", Long.class, id, api.userId(admin.user())))
                .isEqualTo(3);
        assertThat(api.database().single("SELECT roles_version FROM users WHERE id = ?", Long.class, id)).isEqualTo(3);
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void aDeliveryPersonShopsAndCannotManageUsers(CapturedOutput output) throws Exception {
        var admin = api.signedInAdmin();
        var customer = api.registered();
        UUID id = api.userId(customer);
        var before = api.signIn(customer);
        assertThat(api.putRole(admin.token(), id, "DELIVERY_PERSON", 0).statusCode()).isEqualTo(200);
        assertError(api.profile(before.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        var delivery = api.signIn(customer);
        assertThat(api.profile(delivery.accessToken()).statusCode()).isEqualTo(200);
        assertError(api.staffMe(delivery.accessToken()), 403, "ACCESS_DENIED");
        assertError(api.adminUsers(delivery.accessToken(), Map.of()), 403, "ACCESS_DENIED");
        api.assertLogsOmitSecrets(output);
    }

    static void assertDetail(Map<String, Object> body, UUID id, String username, String role, long version) {
        assertThat(body).containsOnlyKeys("id", "username", "role", "superAdmin", "createdAt",
                "rolesVersion", "self", "assignableRoles", "roleChanges")
                .containsEntry("id", id.toString()).containsEntry("username", username)
                .containsEntry("role", role)
                .containsEntry("self", false).containsEntry("superAdmin", false)
                .containsEntry("assignableRoles", List.of("CUSTOMER", "DELIVERY_PERSON", "MODERATOR"));
        assertThat(((Number) body.get("rolesVersion")).longValue()).isEqualTo(version);
    }
}
