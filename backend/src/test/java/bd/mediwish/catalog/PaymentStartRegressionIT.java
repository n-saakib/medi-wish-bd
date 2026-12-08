package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.ResourceBundle;
import java.util.UUID;

import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PaymentTestApi.verifying;
import static bd.mediwish.catalog.PaymentTestApi.with;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-05 (R1; C7, C13–C15, C17): stale values are refused before the gateway (a reduced or cancelled Order
 * is {@code 409 PAYMENT_CHANGED} with no call and no row; a stored {@code OPEN} URL is never replayed for a changed
 * Order; an {@code UNKNOWN} attempt keeps answering {@code VERIFYING}); a reused key with another amount conflicts; a
 * leaked body is {@code 404} on every other scope with byte-identical bodies; a placement id cannot switch method; and a
 * closing account may still pay for an existing Order; an ONLINE placement with a stale total is {@code CHECKOUT_CHANGED}.
 * Owner of the denied-Order {@code 404} matrix.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartRegressionIT {
    private static final String CONFLICT_MESSAGE =
            ResourceBundle.getBundle("messages").getString("error.PLACEMENT_CONFLICT");

    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private CheckoutApi checkout;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(PaymentTestApi.PROVIDER_TIMEOUT.multipliedBy(3));
        payments = PaymentTestApi.start(stub);
        checkout = payments.checkout();
        product = checkout.product("26.00");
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

    private PaymentTestApi.Order twoUnits(String method) throws Exception {
        return payments.guestOrder(method, List.of(line(product, 2)));
    }

    // IT-27-05a (C13)
    @Test
    @DisplayName("IT-27-05a @cross-25-27 an Order reduced before initiation is PAYMENT_CHANGED; the new amount opens")
    void aReducedOrderIsChangedUntilTheNewAmountIsSent() throws Exception {
        var order = twoUnits("ONLINE");
        String reduced = payments.reduceOrder(order.tracking());
        assertThat(reduced).isNotEqualTo(order.total());

        assertError(payments.initiate(order, attempt(order, UUID.randomUUID())), 409, "PAYMENT_CHANGED");
        assertThat(payments.calls(order)).isEmpty();
        assertThat(payments.attempts(order.tracking())).isEmpty();

        payments.opened(payments.initiate(order, CheckoutApi.attemptBody(order.tracking(), UUID.randomUUID(), reduced)),
                201, reduced);
        assertThat(payments.calls(order)).singleElement()
                .satisfies(call -> assertThat(call.field("total_amount")).isEqualTo(reduced));
    }

    // IT-27-05b (C14)
    @Test
    @DisplayName("IT-27-05b @cross-25-27 a cancelled Order is PAYMENT_CHANGED with no call and no row")
    void aCancelledOrderIsChanged() throws Exception {
        var order = twoUnits("ONLINE");
        payments.cancelOrder(order.tracking());
        assertError(payments.initiate(order, attempt(order, UUID.randomUUID())), 409, "PAYMENT_CHANGED");
        assertThat(payments.calls(order)).isEmpty();
        assertThat(payments.attempts(order.tracking())).isEmpty();
    }

    // IT-27-05c (C13, impl 4.5 row 10 before row 11)
    @Test
    @DisplayName("IT-27-05c an Order changed while OPEN never replays its URL; a new key is PAYMENT_IN_PROGRESS")
    void anOrderChangedWhileOpenNeverReplaysTheStoredUrl() throws Exception {
        var order = twoUnits("ONLINE");
        var body = attempt(order, UUID.randomUUID());
        var opened = payments.opened(payments.initiate(order, body), 201, order.total());
        payments.reduceOrder(order.tracking());

        var replay = payments.initiate(order, body);
        assertError(replay, 409, "PAYMENT_CHANGED");
        assertOmits(replay, List.of((String) opened.get("gatewayUrl")));
        assertError(payments.initiate(order, attempt(order, UUID.randomUUID())), 409, "PAYMENT_IN_PROGRESS");
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
    }

    // IT-27-05c2 (C13)
    @Test
    @DisplayName("IT-27-05c2 an Order changed while UNKNOWN still replays VERIFYING for the same key")
    void anOrderChangedWhileUnknownStillReplaysVerifying() throws Exception {
        var order = twoUnits("ONLINE");
        stub.script(ControlledSslCommerz.ERROR_5XX);
        var body = attempt(order, UUID.randomUUID());
        verifying(payments.initiate(order, body), 201, order.total());
        payments.reduceOrder(order.tracking());

        verifying(payments.initiate(order, body), 200, order.total());
        assertThat(payments.calls(order)).hasSize(1);
    }

    // IT-27-05d (C7)
    @Test
    @DisplayName("IT-27-05d the same key with another expectedAmount is PAYMENT_CONFLICT")
    void theSameKeyWithAnotherAmountConflicts() throws Exception {
        var order = twoUnits("ONLINE");
        var body = attempt(order, UUID.randomUUID());
        payments.opened(payments.initiate(order, body), 201, order.total());

        assertError(payments.initiate(order, with(body, "expectedAmount", "1.00")), 409, "PAYMENT_CONFLICT");
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
    }

    // IT-27-05e (C15): the denied-Order matrix
    @Test
    @DisplayName("IT-27-05e @cross-25-27 a leaked body is 404 on every other scope, byte-identical apart from requestId")
    void aLeakedBodyIsTheSame404OnEveryOtherScope() throws Exception {
        var a = twoUnits("ONLINE");
        var aBody = attempt(a, UUID.randomUUID());
        payments.opened(payments.initiate(a, aBody), 201, a.total());
        var aRows = payments.attempts(a.tracking());

        var guestB = checkout.guest();
        var customerC = payments.api().actor("CUSTOMER");
        var customerD = payments.api().actor("CUSTOMER");
        var d = payments.accountOrder(customerD, "ONLINE", List.of(line(product, 1)));
        var dBody = attempt(d, UUID.randomUUID());
        var other = payments.api().actor("CUSTOMER");
        var unknown = CheckoutApi.attemptBody(NotificationTestApi.trackingNumber(), UUID.randomUUID(), a.total());

        var denied = List.of(
                checkout.initiateGuest(guestB, aBody),                 // another binding
                checkout.initiateAccount(customerC, aBody),            // a guest Order on the account route
                checkout.initiateGuest(guestB, dBody),                 // an account Order on the guest route
                checkout.initiateAccount(other, dBody),                // another Customer's Order
                checkout.initiateGuest(a.guest(), unknown),            // an unknown Tracking Number (guest)
                checkout.initiateAccount(customerC, unknown));         // an unknown Tracking Number (account)
        String first = null;
        for (var response : denied) {
            assertError(response, 404, "NOT_FOUND");
            assertOmits(response, List.of(a.tracking(), d.tracking()));
            String normalized = withoutRequestId(response);
            if (first == null) first = normalized;
            else assertThat(normalized).as("byte-identical apart from requestId").isEqualTo(first);
        }
        assertThat(payments.attempts(a.tracking())).isEqualTo(aRows);
        assertThat(payments.attempts(d.tracking())).isEmpty();
        assertThat(payments.calls(a)).hasSize(1);
        assertThat(payments.calls(d)).isEmpty();
    }

    // IT-27-05f (C17)
    @Test
    @DisplayName("IT-27-05f @cross-25-27 a placement id cannot switch method in either direction")
    void aPlacementIdCannotSwitchMethod() throws Exception {
        var p = payments.guestOrder("COD", List.of(line(product, 1)));
        assertPlacementConflict(checkout.placeGuest(p.guest(), with(p.body(), "paymentMethod", "ONLINE")), p.tracking());
        assertThat(method(p.tracking())).isEqualTo("COD");
        assertError(payments.initiate(p, attempt(p, UUID.randomUUID())), 409, "PAYMENT_CHANGED");

        var q = payments.guestOrder("ONLINE", List.of(line(product, 1)));
        assertPlacementConflict(checkout.placeGuest(q.guest(), with(q.body(), "paymentMethod", "COD")), q.tracking());
        assertThat(method(q.tracking())).isEqualTo("ONLINE");

        assertThat(payments.calls(p)).isEmpty();
        assertThat(payments.calls(q)).isEmpty();
        assertThat(payments.attempts(p.tracking())).isEmpty();
    }

    // IT-27-05g (cross-25)
    @Test
    @DisplayName("IT-27-05g @cross-25-27 a closing account cannot place a new Order but pays for an existing one")
    void aClosingAccountStillPaysForAnExistingOrder() throws Exception {
        var customer = payments.api().actor("CUSTOMER");
        var existing = payments.accountOrder(customer, "ONLINE", List.of(line(product, 1)));
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        assertThat(payments.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                customer.userId())).isOne();
        try {
            assertError(checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines, "ONLINE")), 409,
                    "ACCOUNT_CLOSING");
            payments.opened(payments.initiate(existing, attempt(existing, UUID.randomUUID())), 201, existing.total());
        } finally {
            payments.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
    }

    // IT-27-05h (cross-25; the placement-time row E2E-27-06 points to)
    @Test
    @DisplayName("IT-27-05h @cross-25-27 an ONLINE placement with a stale total is CHECKOUT_CHANGED with no Order")
    void aStaleOnlinePlacementIsCheckoutChanged() throws Exception {
        var body = CheckoutApi.body(UUID.randomUUID(), List.of(line(product, 2)), CheckoutApi.address(), "1.00",
                "ONLINE");
        assertError(checkout.placeGuest(checkout.guest(), body), 409, "CHECKOUT_CHANGED");
        assertThat(payments.database().single("SELECT count(*) FROM orders WHERE placement_id = ?", Long.class,
                body.get("placementId"))).isZero();
        assertThat(stub.calls()).isEmpty();
    }

    private static void assertPlacementConflict(HttpResponse<String> response, String tracking) {
        assertThat(response.statusCode()).isEqualTo(409);
        assertThat(json(response)).containsOnlyKeys("code", "message", "requestId", "trackingNumber")
                .containsEntry("code", "PLACEMENT_CONFLICT").containsEntry("message", CONFLICT_MESSAGE)
                .containsEntry("requestId", response.headers().firstValue("X-Request-ID").orElseThrow());
        assertThat(tracking.equals(json(response).get("trackingNumber"))).as("conflict names the Order").isTrue();
    }

    private String method(String tracking) throws Exception {
        return payments.database().single("SELECT payment_method FROM orders WHERE tracking_number = ?", String.class,
                tracking);
    }

    private static String withoutRequestId(HttpResponse<String> response) {
        String id = response.headers().firstValue("X-Request-ID").orElseThrow();
        return response.body().replace(id, "<requestId>");
    }
}
