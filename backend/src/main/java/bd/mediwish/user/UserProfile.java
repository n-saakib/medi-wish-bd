package bd.mediwish.user;

/**
 * The User fields returned to that User after sign-in, refresh and from {@code /api/user/me}, including the one
 * current role so a client needs no staff probe. {@code role} serializes as its upper-case name.
 */
public record UserProfile(String username, String mobile, String email, UserRole role) {
    /** Throws {@link IllegalStateException} unless the User has exactly one role. */
    public static UserProfile from(User user) {
        return new UserProfile(user.username(), user.mobile(), user.email(), user.role());
    }
}
