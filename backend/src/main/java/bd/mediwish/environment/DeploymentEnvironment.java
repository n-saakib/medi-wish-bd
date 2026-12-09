package bd.mediwish.environment;

import java.util.Locale;

/**
 * Ticket 54: the one deployment identity of a process, {@code app.environment}. Only the exact lower-case names are
 * accepted (no trimming, no case folding); the refusal never echoes the configured value.
 */
public enum DeploymentEnvironment {
    PRODUCTION,
    TESTING;

    public static final String RULE = "app.environment must be production or testing";

    /** The configured and stored name: {@code production} or {@code testing}. */
    public String value() {
        return name().toLowerCase(Locale.ROOT);
    }

    /** Throws {@link IllegalStateException} with {@link #RULE} for anything but an exact name. */
    public static DeploymentEnvironment parse(String configured) {
        for (DeploymentEnvironment environment : values()) {
            if (environment.value().equals(configured)) return environment;
        }
        throw new IllegalStateException(RULE);
    }
}
