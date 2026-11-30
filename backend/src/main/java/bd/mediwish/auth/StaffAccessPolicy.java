package bd.mediwish.auth;

import bd.mediwish.user.UserRole;
import java.util.Set;
import java.util.UUID;

/** The current single role's authority and the Super Admin rule; every role, staff included, is granted at sign-in. */
public final class StaffAccessPolicy {
    private StaffAccessPolicy() {}

    static Set<String> authorities(UserRole role) {
        return Set.of("ROLE_" + role.name());
    }

    public static boolean isSuperAdmin(UUID userId, UserRole role, UUID bootstrapSuperAdminId) {
        return bootstrapSuperAdminId != null && bootstrapSuperAdminId.equals(userId) && role == UserRole.ADMIN;
    }
}
