package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PaymentTestApi.verifying;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-02 (I1; C18–C20): a lost placement answer and a restart still replay the {@code ONLINE} Order and let
 * it open one attempt; a lost initiation answer and a restart replay the same session; and a process that loses its
 * record commit after the gateway received the call (crash simulation through {@code DisconnectableTcpProxy}) leaves
 * the attempt {@code INITIATING}, which a fresh process answers {@code VERIFYING} for the same key and
 * {@code PAYMENT_IN_PROGRESS} for a new one, at once and without another call.
 */
@Tag("integration")
@Tag("recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartRecoveryIT {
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

    // IT-27-02a (C18)
    @Test
    @DisplayName("IT-27-02a @cross-25-27 a lost ONLINE placement answer replays after a restart and the Order opens one attempt")
    void aLostPlacementAnswerReplaysAfterARestartAndThenOpensOneAttempt() throws Exception {
        var lines = List.of(line(product, 1));
        var guest = checkout.guest();
        var guestBody = checkout.body(UUID.randomUUID(), lines, "ONLINE");
        checkout.placeGuest(guest, guestBody);                                          // the answer is lost
        var customer = payments.api().actor("CUSTOMER");
        checkout.fillCart(customer, lines);
        var accountBody = checkout.body(UUID.randomUUID(), lines, "ONLINE");
        checkout.placeAccount(customer, accountBody);                                   // the answer is lost

        payments.restart();

        var guestReplay = placed(checkout.placeGuest(guest, guestBody), 200, false, "ONLINE", "PLACED");
        String guestTracking = trackingNumber(guestReplay);
        assertThat(guestTracking.equals(storedTracking(guestBody))).as("guest replay names the stored Order").isTrue();
        assertThat(ordersOf(guestBody)).isOne();
        var guestOrder = new PaymentTestApi.Order(guestTracking, total(guestReplay), null, guestBody, guest, null);
        payments.opened(payments.initiate(guestOrder, attempt(guestOrder, UUID.randomUUID())), 201, guestOrder.total());
        assertThat(payments.attempts(guestTracking)).hasSize(1);
        assertThat(payments.calls(guestOrder)).hasSize(1);

        var accountReplay = placed(checkout.placeAccount(customer, accountBody), 200, false, "ONLINE", "PLACED");
        String accountTracking = trackingNumber(accountReplay);
        assertThat(accountTracking.equals(storedTracking(accountBody))).as("account replay names the stored Order")
                .isTrue();
        assertThat(ordersOf(accountBody)).isOne();
        assertThat(payments.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.userId())).as("Ticket 24: the account cart stays empty").isZero();
        var accountOrder = new PaymentTestApi.Order(accountTracking, total(accountReplay), null, accountBody, null, customer);
        payments.opened(payments.initiate(accountOrder, attempt(accountOrder, UUID.randomUUID())), 201,
                accountOrder.total());
        assertThat(payments.attempts(accountTracking)).hasSize(1);
        assertThat(payments.calls(accountOrder)).hasSize(1);
    }

    // IT-27-02b (C19)
    @Test
    @DisplayName("IT-27-02b a lost initiation answer replays the same session after a restart without a call")
    void aLostInitiationAnswerReplaysTheSameSessionAfterARestart() throws Exception {
        var customer = payments.api().actor("CUSTOMER");
        var order = payments.accountOrder(customer, "ONLINE", List.of(line(product, 2)));
        var body = attempt(order, UUID.randomUUID());
        payments.initiate(order, body);                                                 // the answer is lost
        var before = payments.attempts(order.tracking());
        assertThat(before).singleElement().extracting(PaymentTestApi.Attempt::state).isEqualTo("OPEN");
        String stored = payments.gatewayUrl(before.getFirst().merchantReference());

        payments.restart();

        var replay = payments.opened(payments.initiate(order, body), 200, order.total());
        assertThat(replay.get("gatewayUrl").equals(stored)).as("the replay gives the stored URL").isTrue();
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).isEqualTo(before);
    }

    // IT-27-02c (C20)
    @Test
    @DisplayName("IT-27-02c a crash after gateway receipt leaves INITIATING: same key VERIFYING, new key PAYMENT_IN_PROGRESS")
    void aCrashAfterGatewayReceiptLeavesAnInitiatingAttemptThatBlocksNewKeys() throws Exception {
        var customer = payments.api().actor("CUSTOMER");
        var order = payments.accountOrder(customer, "ONLINE", List.of(line(product, 1)));
        var body = attempt(order, UUID.randomUUID());

        try (var proxy = payments.withProxy(); var crashing = payments.secondProcess(proxy, Map.of())) {
            stub.script(ControlledSslCommerz.runAfterReceipt(proxy::disconnect));
            assertError(PaymentTestApi.initiate(crashing, order, body), 500, "INTERNAL_ERROR");
        }

        try (var fresh = payments.secondProcess(Map.of())) {
            verifying(PaymentTestApi.initiate(fresh, order, body), 200, order.total());
            assertError(PaymentTestApi.initiate(fresh, order, attempt(order, UUID.randomUUID())), 409,
                    "PAYMENT_IN_PROGRESS");
        }
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo("INITIATING");
            assertThat(row.hasGatewayUrl()).isFalse();
        });
    }

    private String storedTracking(Map<String, Object> body) throws Exception {
        return payments.database().single("SELECT tracking_number FROM orders WHERE placement_id = ?", String.class,
                UUID.fromString(body.get("placementId").toString()));
    }

    private long ordersOf(Map<String, Object> body) throws Exception {
        return payments.database().single("SELECT count(*) FROM orders WHERE placement_id = ?", Long.class,
                UUID.fromString(body.get("placementId").toString()));
    }

    private static String total(Map<String, Object> placed) {
        return (String) object(object(placed.get("order")).get("summary")).get("total");
    }
}
