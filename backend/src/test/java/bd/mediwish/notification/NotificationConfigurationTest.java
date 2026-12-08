package bd.mediwish.notification;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.web.server.context.WebServerApplicationContext;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

import static bd.mediwish.notification.NotificationConfiguration.CAPTURE_DIRECTORY_RULE;
import static bd.mediwish.notification.NotificationConfiguration.CAPTURE_PROFILE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.LEASE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.POSITIVE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.PROVIDER_RULE;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N14: the start check's rules and exact messages, in order. */
class NotificationConfigurationTest {
    @TempDir
    Path directory;

    // U-N14
    @Test
    void validTestSettingsStart() {
        assertThatCode(() -> NotificationConfiguration.validate(settings("capture", directory.toString(),
                Duration.ofMinutes(2), 10), "test")).doesNotThrowAnyException();
        assertThatCode(() -> NotificationConfiguration.validate(settings("capture", directory.toString(),
                Duration.ofMinutes(2), 10), "local", "test")).doesNotThrowAnyException();
    }

    @Test
    void theProviderMustBeCapture() {
        for (String provider : new String[] {null, "", " ", "ssl-wireless", "CAPTURE"}) {
            refused(settings(provider, directory.toString(), Duration.ofMinutes(2), 10), PROVIDER_RULE, "test");
        }
    }

    @Test
    void captureRunsOnlyUnderLocalOrTestProfiles() {
        var settings = settings("capture", directory.toString(), Duration.ofMinutes(2), 10);
        refused(settings, CAPTURE_PROFILE_RULE);
        refused(settings, CAPTURE_PROFILE_RULE, "prod");
        refused(settings, CAPTURE_PROFILE_RULE, "test", "prod");
    }

    @Test
    void theCaptureDirectoryMustBeAnExistingWritableAbsoluteDirectory() throws IOException {
        Path regularFile = Files.createFile(directory.resolve("regular-file"));
        for (String path : new String[] {null, "", "relative/capture", directory.resolve("missing").toString(),
                regularFile.toString(), "\0"}) {
            refused(settings("capture", path, Duration.ofMinutes(2), 10), CAPTURE_DIRECTORY_RULE, "test");
        }
    }

    @Test
    void theLeaseMustOutlastAFullBatchOfProviderTimeouts() {
        refused(settings("capture", directory.toString(), Duration.ofSeconds(100), 10), LEASE_RULE, "test");
        refused(settings("capture", directory.toString(), Duration.ofMinutes(2), 50), LEASE_RULE, "test");
        refused(settings("capture", directory.toString(), null, 10), LEASE_RULE, "test");
        assertThatCode(() -> NotificationConfiguration.validate(settings("capture", directory.toString(),
                Duration.ofSeconds(101), 10), "test")).doesNotThrowAnyException();
    }

    @Test
    void batchSizeProviderTimeoutAndRetryBaseMustBePositive() {
        String path = directory.toString();
        Duration lease = Duration.ofMinutes(2);
        Duration second = Duration.ofSeconds(1);
        for (var settings : new NotificationProperties[] {
                timing(path, lease, second, second, 0), timing(path, lease, second, second, -1),
                timing(path, lease, null, second, 10), timing(path, lease, Duration.ZERO, second, 10),
                timing(path, lease, second.negated(), second, 10), timing(path, lease, second, null, 10),
                timing(path, lease, second, Duration.ZERO, 10), timing(path, lease, second, second.negated(), 10),
                timing(path, null, Duration.ZERO, second, 10)}) {
            refused(settings, POSITIVE_RULE, "test");
        }
        assertThatCode(() -> NotificationConfiguration.validate(timing(path, lease, second, second, 1), "test"))
                .doesNotThrowAnyException();
    }

    @Test
    void pollIntervalAndMaxAttemptsMustBePositive() {
        String path = directory.toString();
        Duration lease = Duration.ofMinutes(2);
        Duration second = Duration.ofSeconds(1);
        for (var settings : new NotificationProperties[] {
                limits(path, lease, null, 5), limits(path, lease, Duration.ZERO, 5),
                limits(path, lease, second.negated(), 5), limits(path, lease, second, 0),
                limits(path, lease, second, -1), limits(path, null, Duration.ZERO, 5)}) {
            refused(settings, POSITIVE_RULE, "test");
        }
        assertThatCode(() -> NotificationConfiguration.validate(limits(path, lease, Duration.ofMillis(1), 1), "test"))
                .doesNotThrowAnyException();
    }

    @Test
    void theRulesAreCheckedInOrder() {
        refused(settings("", "relative", Duration.ZERO, 10), PROVIDER_RULE, "prod");
        refused(settings("capture", "relative", Duration.ZERO, 10), CAPTURE_PROFILE_RULE, "prod");
        refused(settings("capture", "relative", Duration.ZERO, 10), CAPTURE_DIRECTORY_RULE, "test");
    }

    @Test
    void theCheckRunsBeforeTheWebServerStartsAndOnStart() {
        var invalid = new NotificationConfiguration.StartCheck(settings("", directory.toString(),
                Duration.ofMinutes(2), 10), new String[] {"test"});
        assertThat(invalid.getPhase()).isLessThan(WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE);
        assertThatThrownBy(invalid::start).hasMessage(PROVIDER_RULE);
        assertThat(invalid.isRunning()).isFalse();
        var valid = new NotificationConfiguration.StartCheck(settings("capture", directory.toString(),
                Duration.ofMinutes(2), 10), new String[] {"test"});
        valid.start();
        assertThat(valid.isRunning()).isTrue();
    }

    @Test
    void theGatewayBeanIsBuiltWithoutIoForAnyDirectory() {
        var configuration = new NotificationConfiguration();
        for (String path : new String[] {null, "", "\0", directory.resolve("missing").toString()}) {
            assertThat(configuration.captureNotificationGateway(settings("capture", path, Duration.ofMinutes(2), 10)))
                    .isNotNull();
        }
    }

    private static void refused(NotificationProperties settings, String rule, String... profiles) {
        assertThatThrownBy(() -> NotificationConfiguration.validate(settings, profiles))
                .isInstanceOf(IllegalStateException.class).hasMessage(rule);
    }

    private static NotificationProperties settings(String provider, String directory, Duration lease, int batchSize) {
        return new NotificationProperties(provider, directory, false, Duration.ofSeconds(5), lease,
                Duration.ofSeconds(10), 5, Duration.ofSeconds(30), batchSize);
    }

    private static NotificationProperties timing(String directory, Duration lease, Duration providerTimeout,
                                                 Duration retryBase, int batchSize) {
        return new NotificationProperties("capture", directory, false, Duration.ofSeconds(5), lease, providerTimeout,
                5, retryBase, batchSize);
    }

    private static NotificationProperties limits(String directory, Duration lease, Duration pollInterval,
                                                 int maxAttempts) {
        return new NotificationProperties("capture", directory, false, pollInterval, lease, Duration.ofSeconds(10),
                maxAttempts, Duration.ofSeconds(30), 10);
    }
}
