package bd.mediwish.monitoring;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.List;

/**
 * {@code app.monitoring.*}, defaulted in {@code application.yaml}. {@code enabled} only decides whether this process runs
 * the scheduled check; an empty {@code alertRecipients} list sends no email. The start rules are
 * {@link MonitoringConfiguration}'s. The thresholds are engineering placeholders, not production values.
 */
@ConfigurationProperties("app.monitoring")
public record MonitoringProperties(boolean enabled, Duration checkInterval, String environment,
                                   List<String> alertRecipients, Duration workerStallAfter, Duration pendingAgeAlert,
                                   Duration exhaustedWindow, int httpServerErrorsAlert) {
    public MonitoringProperties {
        alertRecipients = alertRecipients == null ? List.of() : List.copyOf(alertRecipients);
    }
}
