package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.withSavedAddress;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PaymentTestApi.attempt;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT-27-01 (C1–C6, C21, C23): an {@code ONLINE} placement creates no attempt and contacts no gateway; an
 * initiation opens exactly one attempt through the real adapter against {@link ControlledSslCommerz}, mapped as impl
 * 4.6 with no secret, Product name or client identifier in any field; an identical retry replays without a call; a COD
 * Order never reaches the gateway; replays print the stored method and status (also after a Ticket 34 confirm); and the
 * online {@code ORDER_PLACED} copy is sent. The final gateway field list is pending O1/V2 (guest {@code cus_email}).
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentStartIT {
    private ControlledSslCommerz stub;
    private PaymentTestApi payments;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private Map<String, Object> medicine;
    private Map<String, Object> equipment;

    @BeforeAll
    void seed() throws Exception {
        stub = ControlledSslCommerz.start(PaymentTestApi.PROVIDER_TIMEOUT.multipliedBy(3));
        payments = PaymentTestApi.start(stub);
        checkout = payments.checkout();
        notifications = new NotificationTestApi(checkout);
        medicine = checkout.listed("MEDICINE", "21.00", null);
        equipment = checkout.listed("EQUIPMENT", "34.00", null);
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

    private List<Map<String, Object>> twoLines() {
        return List.of(line(medicine.get("id"), 1), line(equipment.get("id"), 2));
    }

    // IT-27-01a, IT-27-01e, IT-27-01d (guest replay)
    @Test
    @DisplayName("IT-27-01a/e/d @cross-25-27 a guest ONLINE Order opens one attempt; the same key replays without a call")
    void aGuestOnlineOrderOpensOneMappedAttemptAndTheSameKeyReplays() throws Exception {
        var order = payments.guestOrder("ONLINE", twoLines());
        assertThat(order.password()).as("the one-time password").isNotNull();
        assertThat(payments.attempts(order.tracking())).as("placement creates no attempt").isEmpty();
        assertThat(payments.calls(order)).as("placement contacts no gateway").isEmpty();
        assertThat(outboxEvents(order.tracking())).containsExactly("ORDER_PLACED");
        var rows = payments.orderRows(order);

        UUID key = UUID.randomUUID();
        var body = attempt(order, key);
        var response = payments.initiate(order, body);
        var opened = payments.opened(response, 201, order.total());

        var calls = payments.calls(order);
        assertThat(calls).hasSize(1);
        var call = calls.getFirst();
        var attempts = payments.attempts(order.tracking());
        assertThat(attempts).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo("OPEN");
            assertThat(row.amount()).isEqualTo(order.total());
            assertThat(row.currency()).isEqualTo("BDT");
            assertThat(row.hasGatewayUrl()).isTrue();
            assertThat(row.merchantReference().matches("MWP[0-9A-HJKMNP-TV-Z]{20}")).as("reference shape").isTrue();
        });
        String reference = attempts.getFirst().merchantReference();
        // Booleans only: these values are never printed (section 2).
        assertThat(opened.get("gatewayUrl").equals(stub.gatewayUrl(call.sessionKey()))).as("URL is the stub's").isTrue();
        assertThat(opened.get("gatewayUrl").equals(payments.gatewayUrl(reference))).as("URL is stored").isTrue();
        assertThat(call.tranId().equals(reference)).as("tran_id is the reference").isTrue();
        assertThat(List.of(order.tracking(), order.body().get("placementId").toString(), key.toString())
                .contains(call.tranId())).as("tran_id is a fresh reference").isFalse();
        assertMapped(call, order.total(), object(order.body().get("address")), 2);
        var forbidden = new ArrayList<>(List.of((String) medicine.get("name"), (String) medicine.get("genericName"),
                (String) equipment.get("name"), order.guest().binding(), order.body().get("placementId").toString(),
                key.toString()));
        forbidden.addAll(secretForms(order.password()));
        assertOmits("gateway form", String.join("\n", call.form().values()), forbidden);
        assertOmits(response, List.of(reference, order.guest().binding(),
                payments.orderId(order.tracking()).toString(), order.body().get("placementId").toString()));
        // The gateway URL embeds the session key by design (A6); outside that value the answer omits it.
        assertOmits("answer outside gatewayUrl", response.body().replace((String) opened.get("gatewayUrl"), ""),
                List.of(call.sessionKey()));

        // IT-27-01e: the identical body replays the stored attempt.
        var replay = payments.opened(payments.initiate(order, body), 200, order.total());
        assertThat(replay.equals(opened)).as("the replay is the stored answer").isTrue();
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).hasSize(1);
        assertThat(payments.attempts(order.tracking()).getFirst().merchantReference().equals(reference))
                .as("the same attempt").isTrue();
        assertThat(payments.orderRows(order)).as("initiation never changes the Order").isEqualTo(rows);

        // IT-27-01d: the placement replays its stored method without the password.
        placed(payments.replay(order), 200, false, "ONLINE", "PLACED");
    }

    // IT-27-01b, IT-27-01d (account replay)
    @Test
    @DisplayName("IT-27-01b/d @cross-24-27 @cross-33-27 an account ONLINE Order to the default address opens one attempt")
    void anAccountOnlineOrderToTheSavedDefaultAddressOpensOneAttempt() throws Exception {
        var customer = notifications.customer(true);
        var address = new LinkedHashMap<String, Object>(CheckoutApi.address());
        UUID savedId = UUID.randomUUID();
        var saved = new LinkedHashMap<String, Object>(address);
        saved.put("id", savedId);
        saved.put("label", "Home");
        saved.put("isDefault", true);
        assertThat(payments.api().send("POST", "/api/user/me/addresses", customer.actor(), saved).statusCode())
                .isEqualTo(201);
        var lines = twoLines();
        checkout.fillCart(customer.actor(), lines);
        var body = withSavedAddress(checkout.body(UUID.randomUUID(), lines, "ONLINE"), savedId);
        var order = payments.accountOrder(customer.actor(), body);
        assertThat(payments.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.actor().userId())).as("Ticket 24: the account cart is emptied").isZero();
        assertThat(payments.attempts(order.tracking())).isEmpty();
        assertThat(payments.calls(order)).isEmpty();

        UUID key = UUID.randomUUID();
        var response = payments.initiate(order, attempt(order, key));
        payments.opened(response, 201, order.total());

        var calls = payments.calls(order);
        assertThat(calls).hasSize(1);
        assertMapped(calls.getFirst(), order.total(), address, 2);
        assertThat(calls.getFirst().field("cus_email")).isEqualTo(customer.email());
        assertOmits("gateway form", String.join("\n", calls.getFirst().form().values()), List.of(
                (String) medicine.get("name"), (String) medicine.get("genericName"), (String) equipment.get("name"),
                body.get("placementId").toString(), key.toString(), customer.actor().token()));
        assertThat(payments.attempts(order.tracking())).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo("OPEN");
            assertThat(row.amount()).isEqualTo(order.total());
        });

        // Ticket 33: the detail shows ONLINE with the same key set as a COD Order's detail.
        var cod = payments.accountOrder(customer.actor(), "COD", List.of(line(equipment.get("id"), 1)));
        var online = detail(customer.actor(), order.tracking());
        var codDetail = detail(customer.actor(), cod.tracking());
        assertThat(online).containsEntry("paymentMethod", "ONLINE");
        assertThat(codDetail).containsEntry("paymentMethod", "COD");
        assertThat(online.keySet()).isEqualTo(codDetail.keySet());

        placed(payments.replay(order), 200, false, "ONLINE", "PLACED");
    }

    // IT-27-01c, IT-27-01d (COD replay)
    @Test
    @DisplayName("IT-27-01c/d a COD Order never reaches the gateway and replays as COD")
    void aCodOrderIsRefusedInitiationWithoutACallOrARow() throws Exception {
        var order = payments.guestOrder("COD", List.of(line(equipment.get("id"), 1)));
        var rows = payments.orderRows(order);

        assertError(payments.initiate(order, attempt(order, UUID.randomUUID())), 409, "PAYMENT_CHANGED");

        assertThat(payments.calls(order)).isEmpty();
        assertThat(payments.attempts(order.tracking())).isEmpty();
        assertThat(payments.orderRows(order)).isEqualTo(rows);
        placed(payments.replay(order), 200, false, "COD", "PLACED");
    }

    // IT-27-01d (C21)
    @Test
    @DisplayName("IT-27-01d @cross-34-27 a confirmed ONLINE Order replays CONFIRMED and still opens an attempt (O5)")
    void aConfirmedOnlineOrderReplaysItsStoredStatusAndIsStillPayable() throws Exception {
        var customer = payments.api().actor("CUSTOMER");
        var order = payments.accountOrder(customer, "ONLINE", List.of(line(equipment.get("id"), 1)));
        var moderator = payments.api().actor("MODERATOR");
        assertThat(checkout.staffConfirm(moderator, payments.orderId(order.tracking()), Map.of("version", 0)).statusCode())
                .isEqualTo(200);
        assertThat(payments.attempts(order.tracking())).isEmpty();
        assertThat(payments.calls(order)).isEmpty();

        placed(payments.replay(order), 200, false, "ONLINE", "CONFIRMED");
        payments.opened(payments.initiate(order, attempt(order, UUID.randomUUID())), 201, order.total());
        assertThat(payments.calls(order)).hasSize(1);
        assertThat(payments.attempts(order.tracking())).singleElement()
                .extracting(PaymentTestApi.Attempt::state).isEqualTo("OPEN");
    }

    // IT-27-01f (C23)
    @Test
    @DisplayName("IT-27-01f @cross-26-27 online ORDER_PLACED SMS and email are SENT with the online copy")
    void onlineOrdersSendTheOnlinePlacementCopy() throws Exception {
        var guest = payments.guestOrder("ONLINE", List.of(line(equipment.get("id"), 1)));
        var customer = notifications.customer(true);
        var account = payments.accountOrder(customer.actor(), "ONLINE", List.of(line(equipment.get("id"), 1)));

        notifications.runOnce(t0());

        var sms = notifications.delivery(guest.tracking(), "SMS");
        assertThat(sms.state()).isEqualTo("SENT");
        String smsText = capturedText("SMS", sms.dedupeKey(), "text");
        assertOnlineCopy(smsText, guest);
        assertOmits("SMS text", smsText, secretForms(guest.password()));

        var email = notifications.delivery(account.tracking(), "EMAIL");
        assertThat(email.state()).isEqualTo("SENT");
        assertThat(capturedText("EMAIL", email.dedupeKey(), "subject")).contains(account.tracking());
        assertOnlineCopy(capturedText("EMAIL", email.dedupeKey(), "text"), account);
        assertThat(notifications.delivery(account.tracking(), "SMS").state()).isEqualTo("SENT");
    }

    private static void assertOnlineCopy(String text, PaymentTestApi.Order order) {
        assertThat(text).contains(order.tracking(), order.total());
        assertThat(text.toLowerCase(Locale.ROOT)).contains("online").doesNotContain("cash on delivery");
        if (order.isGuest()) assertThat(text).contains("to be paid online");
    }

    private String capturedText(String channel, String dedupeKey, String field) throws Exception {
        var files = NotificationTestApi.captured(payments.database().captureDirectory(), channel, dedupeKey);
        assertThat(files).hasSize(1);
        return (String) files.getFirst().get(field);
    }

    /** Impl 4.6 against the delivery snapshot; the guest {@code cus_email} is pending O1/V2 and not asserted here. */
    private static void assertMapped(ControlledSslCommerz.Call call, String total, Map<String, Object> address,
                                     int lineCount) {
        assertThat(call.credentialMatches()).as("store id and password").isTrue();
        assertThat(call.form()).containsEntry("total_amount", total).containsEntry("currency", "BDT")
                .containsEntry("success_url", PaymentTestApi.RETURN_URL)
                .containsEntry("fail_url", PaymentTestApi.RETURN_URL)
                .containsEntry("cancel_url", PaymentTestApi.RETURN_URL)
                .doesNotContainKey("ipn_url")
                .containsEntry("cus_name", (String) address.get("recipientName"))
                .containsEntry("cus_phone", (String) address.get("mobile"))
                .containsEntry("cus_add1", (String) address.get("addressLine"))
                .containsEntry("cus_city", (String) address.get("city"))
                .containsEntry("cus_country", "Bangladesh")
                .containsEntry("shipping_method", "NO")
                .containsEntry("product_name", "Medi Wish order")
                .containsEntry("product_category", "Medicine")
                .containsEntry("product_profile", "general")
                .containsEntry("num_of_item", Integer.toString(lineCount));
    }

    private List<String> outboxEvents(String tracking) throws Exception {
        return payments.database().query("SELECT e.event_type FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", row -> row.getString(1), tracking);
    }

    private Map<String, Object> detail(CatalogTestApi.Actor actor, String tracking) throws Exception {
        var response = checkout.detail(actor, payments.orderId(tracking));
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }
}
