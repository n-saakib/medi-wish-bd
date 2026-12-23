package bd.mediwish.monitoring;

import bd.mediwish.notification.NotificationProperties;
import org.junit.jupiter.api.Test;
import org.springframework.boot.web.server.context.WebServerApplicationContext;

import java.time.Duration;
import java.util.Arrays;
import java.util.List;

import static bd.mediwish.monitoring.MonitoringConfiguration.POSITIVE_RULE;
import static bd.mediwish.monitoring.MonitoringConfiguration.RECIPIENTS_RULE;
import static bd.mediwish.monitoring.MonitoringConfiguration.SERVER_ERRORS_RULE;
import static bd.mediwish.monitoring.MonitoringConfiguration.WORKER_STALL_RULE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

/** Ticket 53 U-53-04: the 3.2 start rules, each refusal a constant message that echoes no configured value. */
class MonitoringConfigurationTest {
    private static final Duration LEASE = Duration.ofMinutes(2);
    private static final Duration POLL = Duration.ofSeconds(5);

    @Test
    void eachBrokenSettingIsRefusedWithItsRule() {
        for (Duration invalid : Arrays.asList(null, Duration.ZERO, Duration.ofSeconds(-1))) {
            refused("check interval " + invalid, new MonitoringProperties(true, invalid, List.of(),
                    Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofHours(1), 10), POSITIVE_RULE, null);
            refused("worker stall " + invalid, withStall(invalid), POSITIVE_RULE, null);
            refused("pending age " + invalid, new MonitoringProperties(true, Duration.ofMinutes(1), List.of(),
                    Duration.ofMinutes(5), invalid, Duration.ofHours(1), 10), POSITIVE_RULE, null);
            refused("exhausted window " + invalid, new MonitoringProperties(true, Duration.ofMinutes(1), List.of(),
                    Duration.ofMinutes(5), Duration.ofMinutes(15), invalid, 10), POSITIVE_RULE, null);
        }
        for (String invalid : List.of("ops-without-at", "ops@@example.test", "ops@a@example.test", "ops a@example.test",
                "ops-z@example.test\t", "")) {
            refused("recipient '" + invalid + "'", withRecipients("ops-a@example.test", invalid), RECIPIENTS_RULE,
                    invalid.isBlank() ? null : invalid.strip());
        }
        for (int invalid : new int[] {0, -1}) {
            refused("threshold " + invalid, withThreshold(invalid), SERVER_ERRORS_RULE, null);
        }
        accepted("the defaults", monitoring());
        accepted("two recipients", withRecipients("ops-a@example.test", "ops-b@example.test"));
        accepted("threshold 1", withThreshold(1));
    }

    @Test
    void workerStallAfterMustExceedTwoLeasesPlusThePollInterval() {
        // 2 x PT2M + PT5S = PT4M5S
        refused("PT4M5S", withStall(Duration.ofSeconds(245)), WORKER_STALL_RULE, null);
        accepted("PT4M6S", withStall(Duration.ofSeconds(246)));
        // The notification start check reports a missing or non-positive lease or poll; this check must not throw.
        for (Duration invalid : Arrays.asList(null, Duration.ZERO, Duration.ofSeconds(-1))) {
            assertThatCode(() -> MonitoringConfiguration.validate(withStall(Duration.ofMinutes(1)),
                    notifications(invalid, POLL))).as("lease %s", invalid).doesNotThrowAnyException();
            assertThatCode(() -> MonitoringConfiguration.validate(withStall(Duration.ofMinutes(1)),
                    notifications(LEASE, invalid))).as("poll %s", invalid).doesNotThrowAnyException();
        }
    }

    @Test
    void theStartCheckRunsBeforeTheWebServerAndRefusesAnInvalidStart() {
        var valid = new MonitoringConfiguration.StartCheck(monitoring(), notifications(LEASE, POLL));
        assertThat(valid.getPhase()).isEqualTo(WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1);
        valid.start();
        assertThat(valid.isRunning()).isTrue();

        var invalid = new MonitoringConfiguration.StartCheck(withStall(Duration.ofMinutes(1)), notifications(LEASE, POLL));
        assertThatThrownBy(invalid::start).isInstanceOf(IllegalStateException.class).hasMessage(WORKER_STALL_RULE);
        assertThat(invalid.isRunning()).isFalse();
    }

    private static void refused(String row, MonitoringProperties properties, String rule, String value) {
        var thrown = catchThrowable(() ->
                MonitoringConfiguration.validate(properties, notifications(LEASE, POLL)));
        assertThat(thrown).as(row).isInstanceOf(IllegalStateException.class).hasMessage(rule);
        if (value != null) assertThat(thrown.getMessage()).as(row).doesNotContain(value);
    }

    private static void accepted(String row, MonitoringProperties properties) {
        assertThatCode(() -> MonitoringConfiguration.validate(properties, notifications(LEASE, POLL))).as(row)
                .doesNotThrowAnyException();
    }

    private static MonitoringProperties withThreshold(int threshold) {
        return new MonitoringProperties(true, Duration.ofMinutes(1), List.of(), Duration.ofMinutes(5),
                Duration.ofMinutes(15), Duration.ofHours(1), threshold);
    }

    private static MonitoringProperties monitoring() {
        return new MonitoringProperties(true, Duration.ofMinutes(1), List.of(), Duration.ofMinutes(5),
                Duration.ofMinutes(15), Duration.ofHours(1), 10);
    }

    private static MonitoringProperties withRecipients(String... recipients) {
        return new MonitoringProperties(true, Duration.ofMinutes(1), List.of(recipients),
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofHours(1), 10);
    }

    private static MonitoringProperties withStall(Duration stall) {
        return new MonitoringProperties(true, Duration.ofMinutes(1), List.of(), stall,
                Duration.ofMinutes(15), Duration.ofHours(1), 10);
    }

    private static NotificationProperties notifications(Duration lease, Duration poll) {
        return new NotificationProperties("capture", "", true, poll, lease, Duration.ofSeconds(10), 5,
                Duration.ofSeconds(30), 10);
    }
}
