package bd.mediwish.closure;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.time.Duration;

/**
 * {@code app.closure.*}. {@code sweepEnabled} only decides whether this process runs the scheduled sweep; the interval
 * is the delay between passes and must be positive whether or not the sweep runs here. The start rule is
 * {@link ClosureConfiguration}'s, with a constant message that echoes no configured value.
 */
@ConfigurationProperties("app.closure")
public record ClosureProperties(@DefaultValue("true") boolean sweepEnabled,
                                @DefaultValue("PT1M") Duration sweepInterval) {
    public static final String INTERVAL_RULE = "app.closure.sweep-interval must be positive";

    /** Throws {@link IllegalStateException} with {@link #INTERVAL_RULE} when the interval is missing or not positive. */
    void validate() {
        if (sweepInterval == null || !sweepInterval.isPositive()) throw new IllegalStateException(INTERVAL_RULE);
    }
}
