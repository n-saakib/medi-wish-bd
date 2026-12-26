package bd.mediwish.notification;

import bd.mediwish.environment.DeploymentEnvironment;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;

/**
 * Ticket 26 notification wiring for the servlet application only (a non-web start needs no notification setting):
 * binds {@link NotificationProperties}, enables the {@code @Scheduled} worker poll, builds the {@code capture} adapter
 * tolerantly (no IO, so bean creation never fails) and refuses a start that breaks a rule below. The check is a
 * {@link SmartLifecycle} one phase before the web server starts: it runs after every {@code SmartInitializingSingleton}
 * guard (so the storage guard keeps failing first), before the port opens and before scheduled tasks are registered.
 */
@Configuration
@EnableScheduling
@EnableConfigurationProperties(NotificationProperties.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class NotificationConfiguration {
    public static final String PROVIDER_RULE = "app.notifications.provider must be capture";
    public static final String CAPTURE_PROFILE_RULE =
            "capture notifications require the testing environment or only local or test active profiles";
    public static final String CAPTURE_DIRECTORY_RULE =
            "app.notifications.capture-directory must be an existing writable absolute directory";
    public static final String POSITIVE_RULE =
            "app.notifications.batch-size, max-attempts, poll-interval, provider-timeout and retry-base must be positive";
    public static final String LEASE_RULE =
            "app.notifications.lease must be longer than batch-size x provider-timeout";

    private static final List<String> LOCAL_PROFILES = List.of("local", "test");

    @Bean
    CaptureNotificationGateway captureNotificationGateway(NotificationProperties properties) {
        return new CaptureNotificationGateway(directory(properties.captureDirectory()));
    }

    @Bean
    StartCheck notificationStartCheck(NotificationProperties properties, DeploymentEnvironment identity,
                                     Environment environment) {
        return new StartCheck(properties, identity, environment.getActiveProfiles());
    }

    /** Throws {@link IllegalStateException} with the first broken rule: provider, profile, directory, positive timing, then lease. */
    static void validate(NotificationProperties properties, DeploymentEnvironment identity, String... profiles) {
        if (!"capture".equals(properties.provider())) throw new IllegalStateException(PROVIDER_RULE);
        if (identity != DeploymentEnvironment.TESTING
                && (profiles.length == 0 || !LOCAL_PROFILES.containsAll(Arrays.asList(profiles)))) {
            throw new IllegalStateException(CAPTURE_PROFILE_RULE);
        }
        String configured = properties.captureDirectory();
        Path path = configured == null || configured.isBlank() ? null : directory(configured);
        if (path == null || !path.isAbsolute() || !Files.isDirectory(path) || !Files.isWritable(path)) {
            throw new IllegalStateException(CAPTURE_DIRECTORY_RULE);
        }
        Duration lease = properties.lease();
        Duration timeout = properties.providerTimeout();
        Duration retryBase = properties.retryBase();
        Duration pollInterval = properties.pollInterval();
        if (properties.batchSize() <= 0 || properties.maxAttempts() <= 0 || pollInterval == null
                || !pollInterval.isPositive() || timeout == null || !timeout.isPositive() || retryBase == null
                || !retryBase.isPositive()) {
            throw new IllegalStateException(POSITIVE_RULE);
        }
        if (lease == null || lease.compareTo(timeout.multipliedBy(properties.batchSize())) <= 0) {
            throw new IllegalStateException(LEASE_RULE);
        }
    }

    /** An invalid or missing path becomes the empty path, which the start check refuses. */
    private static Path directory(String configured) {
        try {
            return Path.of(configured == null ? "" : configured);
        } catch (InvalidPathException invalid) {
            return Path.of("");
        }
    }

    /** Runs {@link #validate} when the context starts; holds no resource. */
    static final class StartCheck implements SmartLifecycle {
        private final NotificationProperties properties;
        private final DeploymentEnvironment identity;
        private final String[] profiles;
        private volatile boolean running;

        StartCheck(NotificationProperties properties, DeploymentEnvironment identity, String[] profiles) {
            this.properties = properties;
            this.identity = identity;
            this.profiles = profiles.clone();
        }

        @Override
        public void start() {
            validate(properties, identity, profiles);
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
