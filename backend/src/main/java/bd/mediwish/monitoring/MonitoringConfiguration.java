package bd.mediwish.monitoring;

import bd.mediwish.notification.NotificationProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;
import java.util.stream.Stream;

/**
 * Ticket 53 monitoring wiring for the servlet application only (a non-web start needs no monitoring setting): binds
 * {@link MonitoringProperties} and refuses a start that breaks a rule below, with a constant message that echoes no
 * configured value. The check runs in the same phase as the notification start check, before the web server starts.
 * The monitor's {@code @Scheduled} check relies on the {@code @EnableScheduling} of the notification configuration.
 */
@Configuration
@EnableConfigurationProperties(MonitoringProperties.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MonitoringConfiguration {
    public static final String POSITIVE_RULE =
            "app.monitoring.check-interval, worker-stall-after, pending-age-alert and exhausted-window must be positive";
    public static final String ENVIRONMENT_RULE = "app.monitoring.environment must not be blank";
    public static final String RECIPIENTS_RULE =
            "app.monitoring.alert-recipients must be a comma list of addresses, each with one @ and no whitespace";
    public static final String SERVER_ERRORS_RULE = "app.monitoring.http-server-errors-alert must be at least 1";
    public static final String WORKER_STALL_RULE =
            "app.monitoring.worker-stall-after must be longer than 2 x app.notifications.lease + poll-interval";

    @Bean
    StartCheck monitoringStartCheck(MonitoringProperties monitoring, NotificationProperties notifications) {
        return new StartCheck(monitoring, notifications);
    }

    /**
     * Throws {@link IllegalStateException} with the first broken rule: positive durations, environment, recipients,
     * server-error threshold, then the stall rule. The stall rule is skipped when the notification lease or poll
     * interval is missing or not positive, which the notification start check reports.
     */
    static void validate(MonitoringProperties monitoring, NotificationProperties notifications) {
        if (Stream.of(monitoring.checkInterval(), monitoring.workerStallAfter(), monitoring.pendingAgeAlert(),
                monitoring.exhaustedWindow()).anyMatch(duration -> duration == null || !duration.isPositive())) {
            throw new IllegalStateException(POSITIVE_RULE);
        }
        if (monitoring.environment() == null || monitoring.environment().isBlank()) {
            throw new IllegalStateException(ENVIRONMENT_RULE);
        }
        if (!monitoring.alertRecipients().stream().allMatch(MonitoringConfiguration::address)) {
            throw new IllegalStateException(RECIPIENTS_RULE);
        }
        if (monitoring.httpServerErrorsAlert() < 1) throw new IllegalStateException(SERVER_ERRORS_RULE);
        Duration lease = notifications.lease();
        Duration poll = notifications.pollInterval();
        if (lease != null && lease.isPositive() && poll != null && poll.isPositive()
                && monitoring.workerStallAfter().compareTo(lease.multipliedBy(2).plus(poll)) <= 0) {
            throw new IllegalStateException(WORKER_STALL_RULE);
        }
    }

    private static boolean address(String recipient) {
        return recipient.indexOf('@') >= 0 && recipient.indexOf('@') == recipient.lastIndexOf('@')
                && recipient.chars().noneMatch(Character::isWhitespace);
    }

    /** Runs {@link #validate} when the context starts; holds no resource. */
    static final class StartCheck implements SmartLifecycle {
        private final MonitoringProperties monitoring;
        private final NotificationProperties notifications;
        private volatile boolean running;

        StartCheck(MonitoringProperties monitoring, NotificationProperties notifications) {
            this.monitoring = monitoring;
            this.notifications = notifications;
        }

        @Override
        public void start() {
            validate(monitoring, notifications);
            running = true;
        }

        @Override
        public void stop() {
            running = false;
        }

        @Override
        public boolean isRunning() {
            return running;
        }

        @Override
        public int getPhase() {
            return WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1;
        }
    }
}
