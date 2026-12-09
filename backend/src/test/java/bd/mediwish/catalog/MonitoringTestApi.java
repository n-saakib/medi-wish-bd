package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.monitoring.MonitoringProperties;
import bd.mediwish.monitoring.OperationalMonitor;
import bd.mediwish.notification.NotificationSignals;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;

import javax.sql.DataSource;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 53 IT helper: one own application per alert-asserting case (fresh schema, fresh alert book) with the
 * controlled providers; drives {@link OperationalMonitor#runOnce(Instant)} with explicit instants, reads the Admin
 * health body, the recorded alert emails and the server-error count the monitor sees. Holds no bean reference, so
 * every call reaches the current context after a restart.
 */
final class MonitoringTestApi implements AutoCloseable {
    static final String OPS_A = "ops-a@example.test";
    static final String OPS_B = "ops-b@example.test";
    static final String HEALTH = "/actuator/health";
    static final String SEARCH = "/api/products/search";
    /** Worker on: one startup pass, then none for an hour; {@code worker-stall-after} kept valid for that interval. */
    static final Map<String, Object> STALL = Map.of("app.notifications.worker-enabled", "true",
            "app.notifications.poll-interval", "PT1H", "app.monitoring.worker-stall-after", "PT2H");
    private static final Duration DEADLINE = Duration.ofSeconds(15);

    final DiscountTestApi api;
    final CheckoutApi checkout;
    final NotificationTestApi notifications;
    final CatalogTestApi.Actor admin;

    private MonitoringTestApi(DiscountTestApi api) throws Exception {
        this.api = api;
        this.checkout = new CheckoutApi(api);
        this.notifications = new NotificationTestApi(checkout);
        this.admin = api.actor("ADMIN");
    }

    /** A fresh application with the controlled providers, restarted with {@code overrides} when there are any. */
    static MonitoringTestApi start(Map<String, Object> overrides) throws Exception {
        ControlledNotificationProviders.reset();
        var api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        try {
            if (!overrides.isEmpty()) restart(api, overrides);
            return new MonitoringTestApi(api);
        } catch (Exception failure) {
            api.close();
            throw failure;
        }
    }

    /** Restarts the own application with {@code changes}; the schema, Users and sessions are kept. */
    void restart(Map<String, Object> changes) { restart(api, changes); }

    private static void restart(DiscountTestApi api, Map<String, Object> changes) {
        api.application().restart(changes);
        api.today(TODAY); // Restart owns a new calendar bean.
    }

    /** The datasource URL through {@code proxy}, with the harness socket timeout. */
    String proxiedUrl(DisconnectableTcpProxy proxy) {
        return (String) CatalogTestApi.applicationProperties(api.database().applicationProperties(proxy.port()), 3)
                .get("spring.datasource.url");
    }

    /** A stored timestamp, for example {@code SELECT created_at ...}. */
    Instant instant(String sql, Object... parameters) throws SQLException {
        return api.database().single(sql, OffsetDateTime.class, parameters).toInstant();
    }

    /** When the Order's {@code ORDER_PLACED} outbox event was created. */
    Instant eventCreatedAt(String tracking) throws SQLException {
        return instant("SELECT e.created_at FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND e.event_type = 'ORDER_PLACED'", tracking);
    }

    MonitoringProperties monitoring() { return api.application().bean(MonitoringProperties.class); }

    void check(Instant now) { api.application().bean(OperationalMonitor.class).runOnce(now); }

    NotificationSignals.Worker worker() { return api.application().bean(NotificationSignals.class).worker(); }

    /** The startup pass of an enabled worker runs on the scheduler thread; waits up to 15 s for its heartbeat. */
    Instant awaitLastPass() throws Exception {
        awaitUntil(() -> worker().lastPassAt() != null, "startup worker pass");
        return worker().lastPassAt();
    }

    /** Polls {@code condition} every 50 ms; fails with {@code label} when it is still false after 15 s. */
    static void awaitUntil(Callable<Boolean> condition, String label) throws Exception {
        long deadline = System.nanoTime() + DEADLINE.toNanos();
        while (!condition.call()) {
            if (System.nanoTime() >= deadline) throw new AssertionError(label + " not reached within 15 s");
            Thread.sleep(50);
        }
    }

    HttpResponse<String> health() throws Exception { return api.send("GET", HEALTH, admin, null); }

    HttpResponse<String> probe(String group) throws Exception {
        return api.application().send("GET", HEALTH + "/" + group, Map.of(), null);
    }

    /** The {@code operations} component of the Admin health body, asserting the expected HTTP status. */
    @SuppressWarnings("unchecked")
    Map<String, Object> operations(int status) throws Exception {
        var response = health();
        assertThat(response.statusCode()).as("Admin health").isEqualTo(status);
        return (Map<String, Object>) ((Map<String, Object>) json(response).get("components")).get("operations");
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> details(Map<String, Object> operations) {
        return (Map<String, Object>) operations.get("details");
    }

    /** Alert emails recorded by the controlled transport (Order mail is not an alert: it never starts "Alert:"). */
    static List<ControlledNotificationProviders.Call> alertEmails() {
        return ControlledNotificationProviders.calls().stream()
                .filter(call -> call.channel().equals("EMAIL") && call.text().startsWith("Alert: ")).toList();
    }

    static List<ControlledNotificationProviders.Call> alertEmails(String alert, String state) {
        return alertEmails().stream().filter(call -> call.text().lines().toList()
                .containsAll(List.of("Alert: " + alert, "State: " + state))).toList();
    }

    /** A DB-backed public read: the anonymous search. */
    HttpResponse<String> search(String term) throws Exception { return api.send("POST", SEARCH, null, Map.of("q", term)); }

    /**
     * Holds every pool connection (pool size 4, connection timeout 1 s) while one DB-backed request fails; returns that
     * response after the connections are released.
     */
    HttpResponse<String> underPoolPressure() throws Exception {
        var held = new ArrayList<Connection>();
        try {
            var pool = api.application().bean(DataSource.class);
            for (int i = 0; i < 4; i++) held.add(pool.getConnection());
            long started = System.nanoTime();
            var response = search("pool");
            assertThat(Duration.ofNanos(System.nanoTime() - started)).as("fails fast").isLessThan(Duration.ofSeconds(5));
            assertThat(response.statusCode()).isGreaterThanOrEqualTo(500);
            assertThat(probe("liveness").statusCode()).as("liveness while the pool is exhausted").isEqualTo(200);
            return response;
        } finally {
            for (var connection : held) connection.close();
        }
    }

    /** Non-actuator {@code 5xx} requests recorded so far, as the monitor counts them. */
    long serverErrors() {
        return (long) api.application().bean(MeterRegistry.class).find("http.server.requests")
                .tag("outcome", "SERVER_ERROR").timers().stream()
                .filter(timer -> !String.valueOf(timer.getId().getTag("uri")).startsWith("/actuator"))
                .mapToLong(Timer::count).sum();
    }

    /** The timer is recorded after the client has the response; waits up to 15 s for it to reach {@code atLeast}. */
    long awaitServerErrors(long atLeast) throws Exception {
        awaitUntil(() -> serverErrors() >= atLeast, atLeast + " 5xx recorded");
        return serverErrors();
    }

    @Override
    public void close() throws Exception {
        api.close();
    }
}
