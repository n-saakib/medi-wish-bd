package bd.mediwish.testsupport;

import bd.mediwish.auth.AuthProperties;

import java.time.Duration;

/** Synthetic auth settings with the production defaults, for unit tests that build {@link AuthProperties}. */
public final class TestAuthSettings {
    private TestAuthSettings() {}

    /** Five wrong current-password attempts per hour, as application.yaml configures. */
    public static AuthProperties.CurrentPassword currentPassword() {
        return new AuthProperties.CurrentPassword(5, Duration.ofHours(1));
    }

    /** The production lifetimes (15-minute access, 30-day refresh) with Secure cookies. */
    public static AuthProperties properties() {
        return properties(true);
    }

    public static AuthProperties properties(boolean secureCookies) {
        return new AuthProperties(Duration.ofMinutes(15), Duration.ofDays(30), "medi-wish", "medi-wish-api", "unused",
                new AuthProperties.Cookie(secureCookies), currentPassword());
    }
}
