package bd.mediwish.auth;

/** Why a session was revoked; the code is what {@code user_sessions.revoked_reason} stores. */
enum RevocationReason {
    LOGOUT("logout"),
    REFRESH_REPLAY("refresh-replay"),
    USER_UNAVAILABLE("user-unavailable"),
    STAFF_PROVISIONED("staff-provisioned"),
    ROLE_CHANGED("role-changed"),
    EMAIL_CHANGED("email-changed"),
    MOBILE_CHANGED("mobile-changed"),
    ACCOUNT_RECOVERY("account-recovery"),
    ACCOUNT_CLOSED("account-closed");

    final String code;

    RevocationReason(String code) {
        this.code = code;
    }
}
