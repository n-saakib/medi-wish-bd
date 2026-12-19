package bd.mediwish.order;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.time.LocalTime;

/**
 * {@code app.most-sold.*}, defaulted in {@code application.yaml}. {@code runAt} is the Asia/Dhaka whole-minute time from
 * which the nightly ranking is due; {@code checkInterval} is the poll delay (positive, at most one hour);
 * {@code workerEnabled=false} only stops this process's scheduled poll. The rules run here, so a bad value fails
 * binding and the start, and the message echoes no value.
 */
@ConfigurationProperties("app.most-sold")
public record MostSoldProperties(LocalTime runAt, Duration checkInterval, boolean workerEnabled) {
    public static final String RUN_AT_RULE = "app.most-sold.run-at must be a whole-minute time";
    public static final String INTERVAL_RULE = "app.most-sold.check-interval must be positive and at most one hour";

    public MostSoldProperties {
        if (runAt == null || runAt.getSecond() != 0 || runAt.getNano() != 0) {
            throw new IllegalArgumentException(RUN_AT_RULE);
        }
        if (checkInterval == null || !checkInterval.isPositive() || checkInterval.compareTo(Duration.ofHours(1)) > 0) {
            throw new IllegalArgumentException(INTERVAL_RULE);
        }
    }
}
