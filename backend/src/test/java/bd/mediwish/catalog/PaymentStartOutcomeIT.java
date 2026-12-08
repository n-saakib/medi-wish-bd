package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PaymentTestApi.verifying;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-04 (C10–C12): each gateway outcome class is persisted and answered as impl 4.5/D8/D15 says, and
 * nothing re-calls. A definite refusal ({@code FAILED}) leaves {@code NOT_OPENED}, answers {@code 503}, and a new key
 * then opens a new attempt with a new reference (O6); connection refused is per V6 (either branch is accepted and
 * printed). Every uncertain outcome leaves {@code UNKNOWN} with no URL, answers {@code 201 VERIFYING}, replays
 * {@code 200 VERIFYING} for the same key and {@code 409 PAYMENT_IN_PROGRESS} for a new key. Liveness and readiness
 * stay {@code UP}. Units own the full classification table.
 */
@Tag("integration")
@Tag("recovery")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartOutcomeIT {
    private static final Map<String, ControlledSslCommerz.Step> UNCERTAIN = Map.of(
            "MALFORMED", ControlledSslCommerz.MALFORMED,
            "MALFORMED_NO_URL", ControlledSslCommerz.MALFORMED_NO_URL,
            "RESET_AFTER_RECEIPT", ControlledSslCommerz.RESET_AFTER_RECEIPT,
            "ERROR_5XX", ControlledSslCommerz.ERROR_5XX,
            "ERROR_429", ControlledSslCommerz.ERROR_429,
            "ERROR_400_JSON", ControlledSslCommerz.ERROR_400_JSON);

    private final HttpClient health = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(PaymentTestApi.PROVIDER_TIMEOUT.multipliedBy(3));
        payments = PaymentTestApi.start(stub);
        product = payments.checkout().product("28.00");
    }

    @AfterAll
    void close() throws Exception {
        try {
            health.close();
            if (payments != null) payments.close();
        } finally {
            if (stub != null) stub.close();
        }
    }

    @BeforeEach
    void resetStub() { stub.reset(); }

    // IT-27-04 FAILED (C11, O6)
    @Test
    @DisplayName("IT-27-04 FAILED leaves NOT_OPENED and 503; the same key stays 503; a new key opens a new attempt")
    void aFailedAnswerIsNotOpenedAndANewKeyOpensANewAttempt() throws Exception {
        var order = onlineOrder();
        var body = attempt(order, UUID.randomUUID());
        stub.script(ControlledSslCommerz.FAILED);

        assertError(payments.initiate(order, body), 503, "PAYMENT_UNAVAILABLE");
        assertThat(payments.attempts(order.tracking())).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo("NOT_OPENED");
            assertThat(row.hasGatewayUrl()).isFalse();
        });
        assertThat(payments.database().single("SELECT status || '|' || payment_method FROM orders "
                + "WHERE tracking_number = ?", String.class, order.tracking())).isEqualTo("PLACED|ONLINE");
        assertError(payments.initiate(order, body), 503, "PAYMENT_UNAVAILABLE");
        assertThat(payments.calls(order)).hasSize(1);

        payments.opened(payments.initiate(order, attempt(order, UUID.randomUUID())), 201, order.total());
        var rows = payments.attempts(order.tracking());
        assertThat(rows).extracting(PaymentTestApi.Attempt::state).containsExactly("NOT_OPENED", "OPEN");
        assertThat(rows.get(1).merchantReference()).isNotEqualTo(rows.get(0).merchantReference());
        assertThat(payments.calls(order)).hasSize(2);
        assertUp();
    }

    // IT-27-04 refused (C11, V6)
    @Test
    @DisplayName("IT-27-04 a refused connection makes no call: 503 NOT_OPENED, or per the V6 fallback 201 VERIFYING UNKNOWN")
    void aRefusedConnectionMakesNoCall() throws Exception {
        var order = onlineOrder();
        var body = attempt(order, UUID.randomUUID());
        try (TestApplication refused = payments.secondProcess(Map.of(
                "app.payments.sslcommerz.base-url", TestDatabase.PAYMENT_PLACEHOLDER_BASE_URL))) {
            var answer = PaymentTestApi.initiate(refused, order, body);
            var rows = payments.attempts(order.tracking());
            assertThat(rows).hasSize(1);
            if (answer.statusCode() == 503) {
                System.out.println("Ticket 27 V6: connection refused is classified Refused (503, NOT_OPENED)");
                assertError(answer, 503, "PAYMENT_UNAVAILABLE");
                assertThat(rows.getFirst().state()).isEqualTo("NOT_OPENED");
                assertError(PaymentTestApi.initiate(refused, order, body), 503, "PAYMENT_UNAVAILABLE");
            } else {
                System.out.println("Ticket 27 V6: connection refused falls back to Unknown (201 VERIFYING, UNKNOWN)");
                verifying(answer, 201, order.total());
                assertThat(rows.getFirst().state()).isEqualTo("UNKNOWN");
                verifying(PaymentTestApi.initiate(refused, order, body), 200, order.total());
                assertError(PaymentTestApi.initiate(refused, order, attempt(order, UUID.randomUUID())), 409,
                        "PAYMENT_IN_PROGRESS");
            }
            assertThat(rows.getFirst().hasGatewayUrl()).isFalse();
        }
        assertThat(payments.calls(order)).isEmpty();
    }

    // IT-27-04 MALFORMED (both), RESET_AFTER_RECEIPT, ERROR_5XX, ERROR_4XX (both) (C10, C12)
    @ParameterizedTest(name = "IT-27-04 {0} is 201 VERIFYING with an UNKNOWN row and blocks new keys")
    @ValueSource(strings = {"MALFORMED", "MALFORMED_NO_URL", "RESET_AFTER_RECEIPT", "ERROR_5XX", "ERROR_429",
            "ERROR_400_JSON"})
    void anUncertainOutcomeIsVerifyingAndUnknown(String step) throws Exception {
        var order = onlineOrder();
        stub.script(UNCERTAIN.get(step));
        assertUncertain(order, payments.initiate(order, attempt(order, UUID.randomUUID())), attempt(order, UUID.randomUUID()));
    }

    // IT-27-04 FOREIGN_URL (C12)
    @Test
    @DisplayName("IT-27-04 FOREIGN_URL is VERIFYING and UNKNOWN; the foreign URL is in no answer and not in the log")
    void aGatewayUrlOutsideTheAllowedOriginsIsUnknownAndNeverShown(CapturedOutput output) throws Exception {
        var order = onlineOrder();
        stub.script(ControlledSslCommerz.FOREIGN_URL);
        var body = attempt(order, UUID.randomUUID());
        var answer = payments.initiate(order, body);
        var replay = payments.initiate(order, body);

        assertUncertain(order, answer, attempt(order, UUID.randomUUID()));
        var call = payments.calls(order).getFirst();
        String foreign = ControlledSslCommerz.FOREIGN_ORIGIN + ControlledSslCommerz.GATEWAY_PATH + call.sessionKey();
        assertOmits(answer, List.of(foreign, call.sessionKey(), ControlledSslCommerz.FOREIGN_ORIGIN));
        assertOmits(replay, List.of(foreign, call.sessionKey(), ControlledSslCommerz.FOREIGN_ORIGIN));
        assertThat(output.getAll()).contains("HTTP response status=");
        assertOmits("captured output", output.getAll(), List.of(foreign, call.sessionKey()));
    }

    // IT-27-04 HOLD past provider-timeout (C10)
    @Test
    @DisplayName("IT-27-04 HOLD past provider-timeout answers VERIFYING in time; the late SESSION answer changes nothing")
    void aHeldCallPastTheProviderTimeoutIsVerifyingAndALateAnswerChangesNothing() throws Exception {
        var order = onlineOrder();
        stub.script(ControlledSslCommerz.HOLD);
        var body = attempt(order, UUID.randomUUID());

        long started = System.nanoTime();
        var answer = payments.initiate(order, body);
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(elapsed).as("answered within provider-timeout + 2 s")
                .isLessThan(PaymentTestApi.PROVIDER_TIMEOUT.plusSeconds(2));
        verifying(answer, 201, order.total());

        stub.release();
        assertThat(stub.awaitCompleted(1, Duration.ofSeconds(10))).as("the late answer was sent").isTrue();
        assertUncertain(order, answer, attempt(order, UUID.randomUUID()));
    }

    /** The shared UNKNOWN rule: row UNKNOWN without URL; same key 200 VERIFYING; new key 409; calls stay 1; UP. */
    private void assertUncertain(PaymentTestApi.Order order, HttpResponse<String> first, Map<String, Object> newKey)
            throws Exception {
        verifying(first, 201, order.total());
        assertThat(payments.attempts(order.tracking())).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo("UNKNOWN");
            assertThat(row.hasGatewayUrl()).isFalse();
        });
        var calls = payments.calls(order);
        assertThat(calls).hasSize(1);
        var sameKey = attempt(order, UUID.fromString(sameKeyOf(order)));
        verifying(payments.initiate(order, sameKey), 200, order.total());
        assertError(payments.initiate(order, newKey), 409, "PAYMENT_IN_PROGRESS");
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
        assertUp();
    }

    /** The attempt key of the Order's only attempt, read by SQL (it is never in an answer). */
    private String sameKeyOf(PaymentTestApi.Order order) throws Exception {
        return payments.database().single("SELECT a.attempt_key::text FROM payment_attempts a JOIN orders o "
                + "ON o.id = a.order_id WHERE o.tracking_number = ?", String.class, order.tracking());
    }

    private void assertUp() throws Exception {
        for (String group : List.of("liveness", "readiness")) {
            var response = health.send(HttpRequest.newBuilder(payments.application().uri("/actuator/health/" + group))
                    .timeout(Duration.ofSeconds(5)).GET().build(), HttpResponse.BodyHandlers.ofString());
            assertThat(response.statusCode()).as(group).isEqualTo(200);
            assertThat(response.body()).as(group).contains("\"UP\"");
        }
    }

    private PaymentTestApi.Order onlineOrder() throws Exception {
        return payments.guestOrder("ONLINE", List.of(line(product, 1)));
    }
}
