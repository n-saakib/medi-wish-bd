package bd.mediwish.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/** The {@code app.auth} settings; the JWT secret is validated where the codec builds its key. */
@ConfigurationProperties(prefix = "app.auth")
public record AuthProperties(Duration accessTokenLifetime, Duration refreshTokenLifetime, String issuer,
                             String audience, String jwtSecret, Cookie cookie, CurrentPassword currentPassword) {
    public AuthProperties {
        requireAtLeastOneSecond(accessTokenLifetime, "access-token");
        requireAtLeastOneSecond(refreshTokenLifetime, "refresh-token");
        if (currentPassword == null) throw new IllegalStateException("auth current-password settings are required");
    }

    /** {@code secure} may be false only under a local profile; SecurityConfiguration enforces it. */
    public record Cookie(boolean secure) {}

    /** Wrong current-password attempts allowed per User and window before an email or mobile change is refused. */
    public record CurrentPassword(int attemptsPerWindow, Duration window) {
        public CurrentPassword {
            if (attemptsPerWindow < 1) {
                throw new IllegalStateException("auth current-password attempts-per-window must be at least one");
            }
            requireAtLeastOneSecond(window, "current-password window");
        }
    }

    private static void requireAtLeastOneSecond(Duration lifetime, String name) {
        if (lifetime == null || lifetime.toSeconds() < 1) {
            throw new IllegalStateException("auth " + name + " lifetime must be at least one second");
        }
    }
}
