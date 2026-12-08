package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-08 (AC6, recorded, no SLA): initiation runs a fixed number of statements whatever the Order's size;
 * no pooled connection is held during the gateway call (six held calls on a pool of four leave readiness and a public
 * catalog read answering); and an {@code ONLINE} placement costs the same statements as a {@code COD} one (V10).
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartPerformanceIT {
    private static final Duration HOLD_BOUND = Duration.ofSeconds(90);

    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private CheckoutApi checkout;
    private final List<String> products = new ArrayList<>();

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(HOLD_BOUND);
        payments = PaymentTestApi.start(stub);
        checkout = payments.checkout();
        for (int index = 0; index < 10; index++) products.add(checkout.product((20 + index) + ".00"));
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (payments != null) payments.close();
        } finally {
            if (stub != null) stub.close();
        }
    }

    @BeforeEach
    void resetStub() { stub.reset(); }

    // IT-27-08a
    @Test
    @DisplayName("IT-27-08a initiation for a 1-line and a 10-line Order runs equal, positive statement counts")
    void initiationStatementsDoNotGrowWithTheOrder() throws Exception {
        var one = payments.guestOrder("ONLINE", List.of(line(products.getFirst(), 1)));
        var lines = products.stream().map(id -> line(id, 1)).toList();
        var ten = payments.guestOrder("ONLINE", lines);

        var statistics = statistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        try {
            statistics.setStatisticsEnabled(true);
            long oneLine = statements(statistics, () ->
                    payments.opened(payments.initiate(one, attempt(one, UUID.randomUUID())), 201, one.total()));
            long tenLines = statements(statistics, () ->
                    payments.opened(payments.initiate(ten, attempt(ten, UUID.randomUUID())), 201, ten.total()));
            System.out.println("IT-27-08a initiation statements: 1 line " + oneLine + ", 10 lines " + tenLines);
            assertThat(oneLine).isPositive();
            assertThat(tenLines).isEqualTo(oneLine);
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
    }

    // IT-27-08b
    @Test
    @DisplayName("IT-27-08b six held gateway calls on a pool of four leave readiness and a catalog read answering")
    void heldGatewayCallsHoldNoPooledConnection() throws Exception {
        var orders = new ArrayList<PaymentTestApi.Order>();
        for (int index = 0; index < 6; index++) {
            orders.add(payments.guestOrder("ONLINE", List.of(line(products.get(index), 1))));
        }
        for (int index = 0; index < 6; index++) stub.script(ControlledSslCommerz.HOLD);

        try (var second = payments.secondProcess(Map.of("app.payments.provider-timeout", "PT30S"));
             var executor = Executors.newVirtualThreadPerTaskExecutor();
             var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var answers = new ArrayList<Future<HttpResponse<String>>>();
            for (var order : orders) {
                answers.add(executor.submit(() -> heldInitiation(client, second, order)));
            }
            boolean held = false;
            try {
                held = stub.awaitHeld(6, Duration.ofSeconds(20));
                assertThat(held).as("all six gateway calls are held").isTrue();

                long started = System.nanoTime();
                var readiness = client.send(HttpRequest.newBuilder(second.uri("/actuator/health/readiness"))
                        .timeout(Duration.ofSeconds(2)).GET().build(), HttpResponse.BodyHandlers.ofString());
                var readinessTime = Duration.ofNanos(System.nanoTime() - started);
                assertThat(readiness.statusCode()).isEqualTo(200);
                assertThat(readinessTime).isLessThan(Duration.ofSeconds(2));

                started = System.nanoTime();
                var product = second.send("GET", "/api/products/" + products.getFirst(), Map.of(), null);
                var productTime = Duration.ofNanos(System.nanoTime() - started);
                assertThat(product.statusCode()).isEqualTo(200);
                assertThat(productTime).isLessThan(Duration.ofSeconds(2));
                System.out.println("IT-27-08b with six held calls: readiness " + readinessTime.toMillis()
                        + " ms, catalog read " + productTime.toMillis() + " ms");
            } finally {
                stub.release();
            }
            for (int index = 0; index < orders.size(); index++) {
                var order = orders.get(index);
                payments.opened(answers.get(index).get(40, TimeUnit.SECONDS), 201, order.total());
            }
        }
    }

    /**
     * A guest initiation on {@code application} whose request timeout (40 s) outlasts the held-call wait, so a slow
     * start is not reported as a client timeout; {@code TestApplication.send} would give up after 10 s.
     */
    private static HttpResponse<String> heldInitiation(HttpClient client, TestApplication application,
                                                       PaymentTestApi.Order order) throws Exception {
        var request = HttpRequest.newBuilder(application.uri(CheckoutApi.GUEST_PAYMENT_ATTEMPTS))
                .timeout(Duration.ofSeconds(40))
                .POST(HttpRequest.BodyPublishers.ofString(encode(attempt(order, UUID.randomUUID()))));
        CheckoutApi.csrfHeaders(order.guest().csrf(), order.guest().binding()).forEach(request::setHeader);
        request.setHeader("Content-Type", "application/json");
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    // IT-27-08c (V10)
    @Test
    @DisplayName("IT-27-08c an ONLINE placement runs the same statements as a COD placement")
    void anOnlinePlacementCostsTheSameAsCod() throws Exception {
        var lines = List.of(line(products.get(1), 2), line(products.get(2), 1));
        var statistics = statistics();
        boolean originallyEnabled = statistics.isStatisticsEnabled();
        try {
            statistics.setStatisticsEnabled(true);
            long cod = statements(statistics, () -> place(lines, "COD"));
            long online = statements(statistics, () -> place(lines, "ONLINE"));
            System.out.println("IT-27-08c placement statements: COD " + cod + ", ONLINE " + online);
            assertThat(cod).isPositive();
            assertThat(online).isEqualTo(cod);
        } finally {
            statistics.setStatisticsEnabled(originallyEnabled);
        }
        assertThat(stub.calls()).isEmpty();
    }

    private void place(List<Map<String, Object>> lines, String method) throws Exception {
        var guest = checkout.guest();
        var body = checkout.body(UUID.randomUUID(), lines, method);
        placed(checkout.placeGuest(guest, body), 201, true, method, "PLACED");
    }

    private Statistics statistics() {
        return payments.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
    }

    @FunctionalInterface
    private interface Action { void run() throws Exception; }

    private static long statements(Statistics statistics, Action action) throws Exception {
        statistics.clear();
        action.run();
        return statistics.getPrepareStatementCount();
    }
}
