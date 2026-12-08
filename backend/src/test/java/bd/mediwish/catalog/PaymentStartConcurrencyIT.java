package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-03 (I1; C8, C9): per-Order coordination across keys and processes. The first gateway call is held,
 * requests are released together by one latch, and the hold is released once every other request has answered (or
 * the bounded wait ends). With {@code provider-timeout} {@code PT2S} the winner may answer {@code OPEN} or
 * {@code VERIFYING}; the invariants are calls and attempt rows, counted for the test's own Orders.
 */
@Tag("integration")
@Tag("concurrency")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartConcurrencyIT {
    private static final int PARALLEL = 8;

    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(PaymentTestApi.PROVIDER_TIMEOUT.multipliedBy(3));
        payments = PaymentTestApi.start(stub, Map.of(), 10);
        checkout = payments.checkout();
        product = checkout.product("27.00");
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

    // IT-27-03a (C9)
    @Test
    @DisplayName("IT-27-03a eight identical initiations make one call and one row: one 201, seven 200, no 409")
    void eightIdenticalInitiationsMakeOneCallAndOneRow() throws Exception {
        var order = onlineOrder();
        var body = attempt(order, UUID.randomUUID());
        stub.script(ControlledSslCommerz.HOLD);

        var answers = race(nTimes(PARALLEL, () -> payments.initiate(order, body)), PARALLEL - 1);

        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
        assertThat(answers).filteredOn(response -> response.statusCode() == 201).hasSize(1);
        assertThat(answers).filteredOn(response -> response.statusCode() == 409).isEmpty();
        for (var answer : answers) {
            int status = answer.statusCode();
            assertThat(status).isIn(200, 201);
            String state = (String) DiscountTestApi.object(json(answer).get("attempt")).get("state");
            assertThat(state).isIn("VERIFYING", "OPEN");
            if (state.equals("OPEN")) payments.opened(answer, status, order.total());
            else PaymentTestApi.verifying(answer, status, order.total());
        }
    }

    // IT-27-03b (C8, C9)
    @Test
    @DisplayName("IT-27-03b eight different keys make one call and one row: one 201, seven PAYMENT_IN_PROGRESS")
    void eightDifferentKeysMakeOneCallAndOneRow() throws Exception {
        var order = onlineOrder();
        stub.script(ControlledSslCommerz.HOLD);

        var answers = race(nTimes(PARALLEL, () -> payments.initiate(order, attempt(order, UUID.randomUUID()))),
                PARALLEL - 1);

        assertDifferentKeyInvariants(order, answers);
        assertError(payments.initiate(order, attempt(order, UUID.randomUUID())), 409, "PAYMENT_IN_PROGRESS");
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
    }

    // IT-27-03c (C9)
    @Test
    @DisplayName("IT-27-03c different keys split across two processes still make one call and one row")
    void differentKeysAcrossTwoProcessesMakeOneCallAndOneRow() throws Exception {
        var order = onlineOrder();
        stub.script(ControlledSslCommerz.HOLD);
        try (TestApplication second = payments.secondProcess(Map.of())) {
            var requests = new ArrayList<Callable<HttpResponse<String>>>();
            for (int i = 0; i < PARALLEL; i++) {
                boolean onSecond = i % 2 == 1;
                requests.add(() -> onSecond ? PaymentTestApi.initiate(second, order, attempt(order, UUID.randomUUID()))
                        : payments.initiate(order, attempt(order, UUID.randomUUID())));
            }
            var answers = race(requests, PARALLEL - 1);
            assertDifferentKeyInvariants(order, answers);
            assertError(PaymentTestApi.initiate(second, order, attempt(order, UUID.randomUUID())), 409,
                    "PAYMENT_IN_PROGRESS");
        }
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
    }

    // IT-27-03d
    @Test
    @DisplayName("IT-27-03d eight identical ONLINE placements make one Order, one outbox row and no attempt")
    void eightIdenticalOnlinePlacementsMakeOneOrderAndNoAttempt() throws Exception {
        var guest = checkout.guest();
        var body = checkout.body(UUID.randomUUID(), List.of(line(product, 1)), "ONLINE");

        var answers = race(nTimes(PARALLEL, () -> checkout.placeGuest(guest, body)), 0);

        assertThat(answers).filteredOn(response -> response.statusCode() == 201).hasSize(1);
        String tracking = null;
        for (var answer : answers) {
            String number = trackingNumber(placed(answer, answer.statusCode(), answer.statusCode() == 201, "ONLINE",
                    "PLACED"));
            if (tracking == null) tracking = number;
            assertThat(number.equals(tracking)).as("every answer names the one Order").isTrue();
        }
        assertThat(payments.database().single("SELECT count(*) FROM orders WHERE placement_id = ?", Long.class,
                UUID.fromString(body.get("placementId").toString()))).isOne();
        assertThat(payments.database().single("SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, tracking)).isOne();
        assertThat(payments.attempts(tracking)).isEmpty();
        assertThat(payments.calls(tracking)).isEmpty();
    }

    // IT-27-03e
    @Test
    @DisplayName("IT-27-03e two Orders initiated together are both held at the gateway: the exclusion is per Order")
    void twoOrdersInitiatedTogetherAreIndependent() throws Exception {
        var first = onlineOrder();
        var second = onlineOrder();
        stub.script(ControlledSslCommerz.HOLD, ControlledSslCommerz.HOLD);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var a = pool.submit(() -> { start.await(); return payments.initiate(first, attempt(first, UUID.randomUUID())); });
            var b = pool.submit(() -> { start.await(); return payments.initiate(second, attempt(second, UUID.randomUUID())); });
            start.countDown();
            assertThat(stub.awaitHeld(2, Duration.ofSeconds(10))).as("both calls reached the gateway together").isTrue();
            stub.release();
            for (var answer : List.of(a.get(30, TimeUnit.SECONDS), b.get(30, TimeUnit.SECONDS))) {
                assertThat(answer.statusCode()).isEqualTo(201);
            }
        }
        for (var order : List.of(first, second)) {
            assertThat(payments.calls(order)).hasSize(1);
            assertThat(payments.attempts(order.tracking())).hasSize(1);
        }
    }

    private PaymentTestApi.Order onlineOrder() throws Exception {
        return payments.guestOrder("ONLINE", List.of(line(product, 1)));
    }

    private void assertDifferentKeyInvariants(PaymentTestApi.Order order, List<HttpResponse<String>> answers)
            throws Exception {
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
        var created = answers.stream().filter(response -> response.statusCode() == 201).toList();
        assertThat(created).hasSize(1);
        for (var answer : answers) {
            if (answer.statusCode() != 201) assertError(answer, 409, "PAYMENT_IN_PROGRESS");
        }
    }

    private static List<Callable<HttpResponse<String>>> nTimes(int count, Callable<HttpResponse<String>> request) {
        var requests = new ArrayList<Callable<HttpResponse<String>>>();
        for (int i = 0; i < count; i++) requests.add(request);
        return requests;
    }

    /**
     * Sends every request from its own thread, released together by one latch. After {@code releaseAfter} answers
     * (each awaited for at most 30 s) the stub's hold is released; then the rest are collected. Returns every answer.
     */
    private List<HttpResponse<String>> race(List<Callable<HttpResponse<String>>> requests, int releaseAfter)
            throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(requests.size())) {
            var completion = new ExecutorCompletionService<HttpResponse<String>>(pool);
            for (var request : requests) {
                completion.submit(() -> {
                    start.await();
                    return request.call();
                });
            }
            start.countDown();
            var answers = new ArrayList<HttpResponse<String>>();
            try {
                for (int i = 0; i < releaseAfter; i++) {
                    var done = completion.poll(30, TimeUnit.SECONDS);
                    assertThat(done).as("answer %d before the release", i + 1).isNotNull();
                    answers.add(done.get());
                }
            } finally {
                stub.release();
            }
            while (answers.size() < requests.size()) {
                var done = completion.poll(30, TimeUnit.SECONDS);
                assertThat(done).as("answer after the release").isNotNull();
                answers.add(done.get());
            }
            return answers;
        }
    }
}
