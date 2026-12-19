package bd.mediwish.order;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.List;

/**
 * {@code app.work-queues.*}, defaulted in {@code application.yaml}. {@code agingBoundaries} are the two edges of the
 * dashboard's age buckets (under the first, first up to the second, the second or more); they are presentation, not
 * service levels. The rules run here, so a bad value fails binding and the start, and the message echoes no value.
 */
@ConfigurationProperties("app.work-queues")
public record WorkQueueProperties(List<Duration> agingBoundaries) {
    public static final String BOUNDARIES_RULE =
            "app.work-queues.aging-boundaries must be two increasing, positive, whole-hour durations of at most ten years";
    /** Ten years in hours; the service narrows {@code toHours()} to an {@code int}, so a larger value must not bind. */
    static final long MAX_BOUNDARY_HOURS = 87_600;

    public WorkQueueProperties {
        if (agingBoundaries == null || agingBoundaries.size() != 2 || agingBoundaries.stream()
                .anyMatch(boundary -> boundary == null || !boundary.isPositive() || boundary.getNano() != 0
                        || boundary.getSeconds() % 3600 != 0 || boundary.toHours() > MAX_BOUNDARY_HOURS)
                || agingBoundaries.get(0).compareTo(agingBoundaries.get(1)) >= 0) {
            throw new IllegalArgumentException(BOUNDARIES_RULE);
        }
        agingBoundaries = List.copyOf(agingBoundaries);
    }
}
