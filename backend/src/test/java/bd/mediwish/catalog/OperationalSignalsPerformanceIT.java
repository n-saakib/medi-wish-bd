package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;

import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 53 IT-53-12 (record only; Ticket 59 owns acceptance): one monitor check issues one backlog statement whatever
 * the delivered history, and the health and metrics reads issue no backlog statement. Counts are Hibernate statements
 * as in {@code OrderNotificationPerformanceIT} (the {@code db} indicator's {@code isValid()} is not counted); timings
 * are printed for information.
 */
@Tag("integration")
@Tag("performance")
class OperationalSignalsPerformanceIT {
    private static final int SEEDED_EVENTS = 5_000;

    @Test
    @DisplayName("IT-53-12 @cross-26-53 the monitor check and diagnostics reads cost the same for 1 and 10,000 rows")
    void theCheckAndReadsCostTheSameForOneAndTenThousandRows() throws Exception {
        try (var m = MonitoringTestApi.start(Map.of())) {
            var statistics = m.api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                    .getStatistics();
            statistics.setStatisticsEnabled(true);
            m.notifications.guestOrder();                                       // one queued (due) row
            Instant now = t0().plus(Duration.ofHours(1));
            m.check(now);                                                       // warm-up

            long smallCheck = check(m, statistics, now, "1 row");
            long smallHealth = read(m, statistics, MonitoringTestApi.HEALTH, "health, 1 row");
            long smallMetrics = read(m, statistics, "/actuator/metrics/mediwish.notifications.oldest.age", "metrics, 1 row");

            seedDelivered(m, now.minus(Duration.ofMinutes(30)));
            assertThat(m.api.database().single("SELECT count(*) FROM notification_deliveries WHERE state = 'SENT'",
                    Long.class)).isEqualTo(2L * SEEDED_EVENTS);

            assertThat(check(m, statistics, now, "10,000 rows")).as("one backlog statement").isEqualTo(smallCheck).isOne();
            assertThat(read(m, statistics, MonitoringTestApi.HEALTH, "health, 10,000 rows")).isEqualTo(smallHealth);
            assertThat(read(m, statistics, "/actuator/metrics/mediwish.notifications.oldest.age", "metrics, 10,000 rows"))
                    .isEqualTo(smallMetrics);
        }
    }

    private static long check(MonitoringTestApi m, Statistics statistics, Instant now, String label) {
        statistics.clear();
        long started = System.nanoTime();
        m.check(now);
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 53 IT-53-12 monitor runOnce, %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    private static long read(MonitoringTestApi m, Statistics statistics, String path, String label) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        assertThat(m.api.send("GET", path, m.admin, null).statusCode()).as(path).isIn(200, 503);
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 53 IT-53-12 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    /** 5,000 seeded Orders with outbox events, each with a SENT SMS and EMAIL delivery: 10,000 delivered rows. */
    private static void seedDelivered(MonitoringTestApi m, Instant createdAt) throws Exception {
        try (var connection = m.api.database().connect()) {
            connection.setAutoCommit(false);
            for (int i = 0; i < SEEDED_EVENTS; i++) NotificationTestApi.seedOrder(connection, null, createdAt);
            try (var statement = connection.createStatement()) {
                // md5 hex upper-cased uses only 0-9 and A-F, all inside the dedupe-key alphabet.
                statement.executeUpdate("INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, "
                        + "state, attempts, created_at, updated_at) SELECT gen_random_uuid(), e.id, c.channel, "
                        + "upper(substr(md5(e.id::text || c.channel), 1, 20)), 'SENT', 1, e.created_at, e.created_at "
                        + "FROM outbox_events e CROSS JOIN (VALUES ('SMS'), ('EMAIL')) AS c(channel) "
                        + "JOIN orders o ON o.id = e.order_id WHERE o.recipient_name = 'Seeded Recipient'");
            }
            connection.commit();
        }
    }
}
