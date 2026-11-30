package bd.mediwish.auth;

import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;
import java.util.UUID;
import static bd.mediwish.user.UserRole.*;
import static org.assertj.core.api.Assertions.assertThat;

class StaffAccessPolicyTest {
    @Test
    void everyRoleStaffIncludedReceivesExactlyItsOwnRoleAuthority() {
        for (UserRole role : UserRole.values()) {
            assertThat(StaffAccessPolicy.authorities(role)).containsExactly("ROLE_" + role.name());
        }
    }

    @Test
    void theSuperAdminIsTheBootstrapUserOnlyWhileTheyHoldAdmin() {
        UUID userId = UUID.randomUUID();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, userId)).isTrue();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, MODERATOR, userId)).isFalse();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, UUID.randomUUID())).isFalse();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, null)).isFalse();
    }
}
