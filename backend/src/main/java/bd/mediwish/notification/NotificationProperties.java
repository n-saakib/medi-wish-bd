package bd.mediwish.notification;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * {@code app.notifications.*}. {@code provider} and {@code captureDirectory} have no default; the rest default in
 * {@code application.yaml}. There is deliberately no switch that disables transactional messages: {@code workerEnabled}
 * only decides whether this process polls. The start rules are {@link NotificationConfiguration}'s.
 */
@ConfigurationProperties("app.notifications")
public record NotificationProperties(String provider, String captureDirectory, boolean workerEnabled,
                                     Duration pollInterval, Duration lease, Duration providerTimeout, int maxAttempts,
                                     Duration retryBase, int batchSize) {}
