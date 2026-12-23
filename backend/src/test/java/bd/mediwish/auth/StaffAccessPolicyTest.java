package bd.mediwish.auth;

import org.junit.jupiter.api.Test;
import java.util.UUID;
import static bd.mediwish.user.UserRole.*;
import static org.assertj.core.api.Assertions.assertThat;

class StaffAccessPolicyTest {

    @Test
    void theSuperAdminIsTheBootstrapUserOnlyWhileTheyHoldAdmin() {
        UUID userId = UUID.randomUUID();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, userId)).isTrue();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, MODERATOR, userId)).isFalse();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, UUID.randomUUID())).isFalse();
        assertThat(StaffAccessPolicy.isSuperAdmin(userId, ADMIN, null)).isFalse();
    }
}
