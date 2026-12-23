package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.CheckoutApi.withSavedAddress;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Order history and details on real PostgreSQL. The account's own Orders only, newest first in pages of 20, never a
 * guest Order sharing its mobile, and an Order placed between two page reads skips no existing Order (Ticket 33 C1, C2,
 * C4, C14). Another User's, a guest, an unknown and a malformed Order id answer one identical {@code 404}, for staff
 * too (C5, C8). The one frozen snapshot test of checkout and history: the detail and the stored rows do not change with
 * a later Discount end, price, name, deactivation, or saved-address edit and deletion (C3; Ticket 25 IT-5, IT-7). A
 * contact or role change keeps the history and gives none of it to a later holder of the old contact (C6, C7, S6); a
 * staff confirmation or rejection reads back without review text (Ticket 34 C13, Ticket 37); the log holds no Order
 * data (C13). Every answer is {@code no-store} ({@code TestApplication} asserts it on each call).
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderHistoryIT {
    static final String ADDRESSES = "/api/user/me/addresses";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private AccountCartApi carts;
    private String product;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        carts = new AccountCartApi(api);
        product = checkout.product("27.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1: C1, C2, C4, C14
    @Test
    @Tag("contract")
    void anAccountSeesOnlyItsOwnOrdersNewestFirstInPagesOfTwenty() throws Exception {
        String mobile = "019" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
        var lines = List.of(line(product, 2));
        String guestFirst = trackingNumber(placed(checkout.placeGuest(checkout.guest(), guestBody(lines, mobile)),
                201, true));
        var account = carts.register("CUSTOMER", mobile, "history." + token() + "@example.test");
        var customer = carts.signIn(account);
        assertThat(page(checkout.history(customer, ""))).isEqualTo(Map.of("items", List.of(), "page", 0,
                "size", 20, "totalItems", 0));

        UUID saved = UUID.randomUUID();
        assertThat(saveAddress(customer, saved, CheckoutApi.address()).statusCode()).isEqualTo(201);
        String first = place(customer, lines, saved);
        String second = place(customer, lines, null);
        String guestLater = trackingNumber(placed(checkout.placeGuest(checkout.guest(), guestBody(lines, mobile)),
                201, true));

        var history = page(checkout.history(customer, ""));
        assertThat(trackingNumbers(history)).containsExactly(second, first).doesNotContain(guestFirst, guestLater);
        assertThat(history).containsEntry("page", 0).containsEntry("size", 20).containsEntry("totalItems", 2);
        for (var item : items(history, "items")) assertThat(item).isEqualTo(stored((String) item.get("trackingNumber")));

        for (int i = 0; i < 21; i++) place(customer, lines, null);
        var zero = page(checkout.history(customer, "?page=0"));
        var one = page(checkout.history(customer, "?page=1"));
        assertThat(items(zero, "items")).hasSize(20);
        assertThat(items(one, "items")).hasSize(3);
        assertThat(zero).containsEntry("page", 0).containsEntry("totalItems", 23);
        assertThat(one).containsEntry("page", 1).containsEntry("totalItems", 23);
        var all = new ArrayList<>(ids(zero));
        all.addAll(ids(one));
        assertThat(all).isEqualTo(api.database().query("SELECT id::text FROM orders WHERE customer_user_id = ? "
                + "ORDER BY placed_at DESC, id DESC", row -> row.getString(1), account.userId()));
        assertThat(page(checkout.history(customer, "?page=5"))).isEqualTo(Map.of("items", List.of(), "page", 5,
                "size", 20, "totalItems", 23));
        for (String bad : List.of("?page=-1", "?size=50"))
            assertError(checkout.history(customer, bad), 400, "INVALID_REQUEST");

        // C14: an Order placed between page 0 and page 1 skips none of the Orders that existed before it.
        var before = new LinkedHashSet<>(all);
        var read = new LinkedHashSet<>(ids(page(checkout.history(customer, "?page=0"))));
        place(customer, lines, null);
        read.addAll(ids(page(checkout.history(customer, "?page=1"))));
        assertThat(read).containsAll(before);
    }

    // IT-3: C5, C8, guest credentials independent
    @Test
    @Tag("regression")
    void anotherUsersAGuestAnUnknownAndAMalformedIdAnswerTheSameNotFound() throws Exception {
        var lines = List.of(line(product, 1));
        var owner = api.actor("CUSTOMER");
        var other = api.actor("CUSTOMER");
        String ownTracking = place(owner, lines, null);
        String own = orderId(ownTracking);
        String foreign = orderId(place(other, lines, null));
        String guestTracking = placeGuest(lines);
        String guest = orderId(guestTracking);
        var guestRows = checkout.orderRows(guestTracking);

        var bodies = new ArrayList<String>();
        for (String id : List.of(foreign, guest, UUID.randomUUID().toString(), "not-a-uuid", own.toUpperCase())) {
            var refused = checkout.detail(owner, id);
            assertError(refused, 404, "NOT_FOUND");
            assertOmits(refused, List.of(id, foreign, guest, guestTracking));
            bodies.add(withoutRequestId(refused));
        }
        // Staff read only their own account Orders on the customer route.
        for (String role : List.of("MODERATOR", "ADMIN")) {
            var staff = api.actor(role);
            String theirs = place(staff, lines, null);
            assertThat(trackingNumbers(page(checkout.history(staff, "")))).as(role).containsExactly(theirs);
            var refused = checkout.detail(staff, own);
            assertThat(refused.statusCode()).as(role + " reading a customer's Order").isEqualTo(404);
            assertError(refused, 404, "NOT_FOUND");
            bodies.add(withoutRequestId(refused));
        }
        assertThat(bodies).containsOnly(bodies.getFirst());
        assertThat(detail(checkout.detail(owner, own))).containsEntry("id", own);
        assertThat(trackingNumbers(page(checkout.history(owner, "")))).containsExactly(ownTracking);
        var named = checkout.history(owner, "?userId=" + other.userId());
        assertError(named, 400, "INVALID_REQUEST");
        assertOmits(named, List.of(other.userId().toString()));
        assertThat(checkout.orderRows(guestTracking)).isEqualTo(guestRows);
    }

    // IT-1: C3
    @Test
    @Tag("contract")
    void theDetailIsTheStoredSnapshotAndLaterChangesLeaveItUnchanged() throws Exception {
        var admin = checkout.admin();
        var medicine = checkout.listed("MEDICINE", "45.00", "50.00");
        UUID medicineId = UUID.fromString((String) medicine.get("id"));
        var discount = api.discount(admin, "PRODUCT", medicineId, "FLAT", "3.00", TODAY, null);
        String equipment = checkout.product("12.50");
        var customer = api.actor("CUSTOMER");
        var address = CheckoutApi.address();
        UUID saved = UUID.randomUUID();
        assertThat(saveAddress(customer, saved, address).statusCode()).isEqualTo(201);
        var lines = List.of(line(medicine.get("id"), 2), line(equipment, 1));
        checkout.fillCart(customer, lines);
        var answer = object(placed(checkout.placeAccount(customer,
                withSavedAddress(checkout.body(UUID.randomUUID(), lines), saved)), 201, false).get("order"));
        String tracking = (String) answer.get("trackingNumber");
        String id = orderId(tracking);

        var detail = detail(checkout.detail(customer, id));
        assertThat(detail).containsEntry("id", id).containsEntry("trackingNumber", tracking)
                .containsEntry("status", "PLACED").containsEntry("paymentMethod", "COD")
                .containsEntry("placedAt", answer.get("placedAt")).containsEntry("summary", withOriginalTotal(answer.get("summary")))
                .containsEntry("delivery", address);
        assertThat(detail.get("placedAt")).isEqualTo(stored(tracking).get("placedAt"));
        assertThat(items(detail, "lines")).isEqualTo(api.database().query("SELECT l.name, l.sale_unit, l.quantity, "
                + "l.unit_price::text, l.line_total::text FROM order_lines l JOIN orders o ON o.id = l.order_id "
                + "WHERE o.tracking_number = ? ORDER BY l.line_number", row -> {
                    var stored = new LinkedHashMap<String, Object>();
                    stored.put("name", row.getString(1));
                    stored.put("saleUnit", row.getString(2));
                    stored.put("quantity", row.getInt(3));
                    stored.put("originalQuantity", row.getInt(3));
                    stored.put("unitPrice", row.getString(4));
                    stored.put("lineTotal", row.getString(5));
                    return stored;
                }, tracking));
        assertThat(items(detail, "lines")).extracting(line -> line.get("unitPrice")).containsExactly("42.00", "12.50");
        BigDecimal sum = items(detail, "lines").stream().map(line -> new BigDecimal((String) line.get("lineTotal")))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(object(detail.get("summary")).get("items")).isEqualTo(sum.toPlainString());
        String guestTracking = placeGuest(List.of(line(medicine.get("id"), 1)));
        String before = checkout.detail(customer, id).body();
        String listBefore = checkout.history(customer, "").body();
        var rows = checkout.orderRows(tracking);
        var guestRows = checkout.orderRows(guestTracking);

        api.end(admin, discount);
        var current = api.price(admin, api.get(admin, medicineId), "47.00");
        current = api.edit(admin, current, Map.of("name", "Renamed " + token()));
        api.edit(admin, current, Map.of("active", false));
        var edit = new LinkedHashMap<String, Object>(CheckoutApi.address());
        edit.put("label", "Edited");
        edit.put("isDefault", true);
        edit.put("version", 0);
        assertThat(api.send("PUT", ADDRESSES + "/" + saved, customer, edit).statusCode()).isEqualTo(200);
        assertThat(checkout.detail(customer, id).body()).isEqualTo(before);
        assertThat(api.send("DELETE", ADDRESSES + "/" + saved + "?version=1", customer, null).statusCode())
                .isEqualTo(200);

        assertThat(checkout.detail(customer, id).body()).isEqualTo(before);
        assertThat(checkout.history(customer, "").body()).isEqualTo(listBefore);
        assertThat(checkout.orderRows(tracking)).as("stored account Order").isEqualTo(rows);
        assertThat(checkout.orderRows(guestTracking)).as("stored guest Order").isEqualTo(guestRows);
    }

    // IT-1: C9
    @Test
    @Tag("contract")
    void aClosingAccountReadsItsWholeHistoryButCannotPlace() throws Exception {
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(product, 1));
        String id = orderId(place(customer, lines, null));
        checkout.fillCart(customer, lines);
        var next = checkout.body(UUID.randomUUID(), lines);
        String list = checkout.history(customer, "").body();
        String detail = checkout.detail(customer, id).body();

        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                customer.userId())).isOne();
        try {
            assertThat(page(checkout.history(customer, ""))).containsEntry("totalItems", 1);
            assertThat(checkout.history(customer, "").body()).isEqualTo(list);
            assertThat(checkout.detail(customer, id).body()).isEqualTo(detail);
            assertError(checkout.placeAccount(customer, next), 409, "ACCOUNT_CLOSING");
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", customer.userId());
        }
    }

    // IT-3: C6, C7 (revoked session, role change), S6
    @Test
    @Tag("regression")
    void contactAndRoleChangesKeepTheHistoryAndGiveNoneOfItToTheOldContact() throws Exception {
        String oldMobile = mobile();
        String oldEmail = "access." + token() + "@example.test";
        var account = carts.register("CUSTOMER", oldMobile, oldEmail);
        var saving = carts.signIn(account);
        var otherSession = carts.signIn(account);
        var lines = List.of(line(product, 1));
        place(saving, lines, null);
        place(saving, lines, null);
        String history = checkout.history(saving, "").body();
        assertThat(checkout.history(otherSession, "").body()).isEqualTo(history);

        var profile = json(api.send("GET", "/api/user/me/profile", saving, null));
        var change = new LinkedHashMap<String, Object>();
        change.put("fullName", "History Owner");
        change.put("email", "changed." + token() + "@example.test");
        change.put("mobile", mobile());
        change.put("dateOfBirth", profile.get("dateOfBirth"));
        change.put("version", profile.get("version"));
        change.put("currentPassword", account.password());
        assertThat(api.send("PUT", "/api/user/me/profile", saving, change).statusCode()).isEqualTo(200);

        assertError(checkout.history(otherSession, ""), 401, "AUTHENTICATION_REQUIRED");
        assertThat(checkout.history(saving, "").body()).isEqualTo(history);
        assertThat(checkout.history(carts.signIn(account), "").body()).isEqualTo(history);
        var oldContact = carts.signIn(carts.register("CUSTOMER", oldMobile, oldEmail));
        assertThat(page(checkout.history(oldContact, ""))).containsEntry("totalItems", 0);

        var admin = checkout.admin();
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "MODERATOR", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        assertError(checkout.history(saving, ""), 401, "AUTHENTICATION_REQUIRED");
        var moderator = carts.signIn(account);
        assertThat(moderator.role()).isEqualTo("MODERATOR");
        assertThat(checkout.history(moderator, "").body()).isEqualTo(history);
    }

    // Ticket 34 C13, Ticket 37 (cross-33-37): a staff decision reads back in the owner's list and detail, no reason.
    @Test
    @Tag("contract")
    void confirmedAndRejectedOrdersReadBackWithTheirStatusAndNoReviewText() throws Exception {
        var confirmedOwner = api.actor("CUSTOMER");
        String tracking = place(confirmedOwner, List.of(line(product, 1)), null);
        String id = orderId(tracking);
        assertThat(checkout.staffConfirm(api.actor("MODERATOR"), id, Map.of("version", 0)).statusCode())
                .as("confirm").isEqualTo(200);
        assertThat(detail(checkout.detail(confirmedOwner, id))).as("confirmed detail")
                .containsEntry("status", "CONFIRMED");
        assertThat(items(page(checkout.history(confirmedOwner, "")), "items")).as("confirmed list").singleElement()
                .satisfies(item -> assertThat(item).containsEntry("status", "CONFIRMED").isEqualTo(stored(tracking)));

        var rejectedOwner = api.actor("CUSTOMER");
        var review = new ManualReviewTestApi(checkout);
        var order = review.flagged(rejectedOwner);
        assertThat(review.reject(api.actor("MODERATOR"), order.id(), 0, "Synthetic history reason").statusCode())
                .as("reject").isEqualTo(200);
        var shown = checkout.detail(rejectedOwner, order.id());
        assertThat(detail(shown)).as("rejected detail").containsEntry("status", "CANCELLED");
        assertThat(shown.body()).as("rejected detail text")
                .doesNotContain("Synthetic history reason", "review", "reason");
        assertThat(items(page(checkout.history(rejectedOwner, "")), "items")).as("rejected list").singleElement()
                .satisfies(item -> assertThat(item).containsEntry("status", "CANCELLED")
                        .isEqualTo(stored(order.tracking())));
    }

    // IT-3: C13
    @Test
    @Tag("regression")
    void readsLeaveNoOrderIdTrackingNumberOrDeliveryDataInTheLog(CapturedOutput output) throws Exception {
        var customer = api.actor("CUSTOMER");
        checkout.fillCart(customer, List.of(line(product, 1)));
        var body = checkout.body(UUID.randomUUID(), List.of(line(product, 1)));
        String tracking = trackingNumber(placed(checkout.placeAccount(customer, body), 201, false));
        String id = orderId(tracking);
        String foreign = orderId(placeGuest(List.of(line(product, 1))));

        var shown = detail(checkout.detail(customer, id));
        page(checkout.history(customer, ""));
        page(checkout.history(customer, "?page=3"));
        assertError(checkout.detail(customer, foreign), 404, "NOT_FOUND");
        assertError(checkout.detail(customer, "not-a-uuid"), 404, "NOT_FOUND");
        assertError(checkout.history(customer, "?page=" + tracking), 400, "INVALID_REQUEST");

        var secrets = new ArrayList<String>(List.of(id, foreign, tracking));
        object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** Fills the cart and places one Order (typed address, or the saved one); returns its Tracking Number. */
    private String place(CatalogTestApi.Actor actor, List<Map<String, Object>> lines, UUID savedAddress)
            throws Exception {
        checkout.fillCart(actor, lines);
        var body = checkout.body(UUID.randomUUID(), lines);
        return trackingNumber(placed(checkout.placeAccount(actor,
                savedAddress == null ? body : withSavedAddress(body, savedAddress)), 201, false));
    }

    private String placeGuest(List<Map<String, Object>> lines) throws Exception {
        return trackingNumber(placed(checkout.placeGuest(checkout.guest(), checkout.body(UUID.randomUUID(), lines)),
                201, true));
    }

    private Map<String, Object> guestBody(List<Map<String, Object>> lines, String mobile) throws Exception {
        var address = CheckoutApi.address();
        address.put("mobile", mobile);
        return CheckoutApi.body(UUID.randomUUID(), lines, address, checkout.expectedTotal(lines));
    }

    private HttpResponse<String> saveAddress(CatalogTestApi.Actor actor, UUID id, Map<String, Object> address)
            throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("id", id);
        body.put("label", "Home");
        body.putAll(address);
        body.put("isDefault", false);
        return api.send("POST", ADDRESSES, actor, body);
    }

    String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    private static String mobile() {
        return "016" + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
    }

    private static String withoutRequestId(HttpResponse<String> response) {
        return response.body().replace(response.headers().firstValue("X-Request-ID").orElseThrow(), "");
    }

    /** The list item the stored {@code orders} row should produce. */
    private Map<String, Object> stored(String tracking) throws Exception {
        return api.database().query("SELECT id::text, tracking_number, status, placed_at, original_total::text "
                + "FROM orders WHERE tracking_number = ?", row -> {
                    var item = new LinkedHashMap<String, Object>();
                    item.put("id", row.getString(1));
                    item.put("trackingNumber", row.getString(2));
                    item.put("status", row.getString(3));
                    item.put("placedAt", row.getObject(4, OffsetDateTime.class).toInstant().toString());
                    item.put("total", row.getString(5));
                    return (Map<String, Object>) item;
                }, tracking).getFirst();
    }

    /** A {@code 200} history page: exactly the contract keys, each item exactly its five keys. */
    static Map<String, Object> page(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("history status").isEqualTo(200);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("items", "page", "size", "totalItems");
        for (var item : items(body, "items")) {
            assertThat(item.keySet()).containsExactly("id", "trackingNumber", "status", "placedAt", "total");
            assertThat((String) item.get("trackingNumber")).matches(TRACKING);
            assertThat((String) item.get("id")).isEqualTo(UUID.fromString((String) item.get("id")).toString());
        }
        return body;
    }

    /** Ticket 39: the placement answer's four-key summary; an unrevised Order's detail adds its original total. */
    private static Map<String, Object> withOriginalTotal(Object placed) {
        var summary = new LinkedHashMap<>(object(placed));
        summary.put("originalTotal", summary.get("total"));
        return summary;
    }

    /** A {@code 200} detail: exactly the contract keys at every level. */
    static Map<String, Object> detail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("detail status").isEqualTo(200);
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        // Ticket 38 adds the cancellation option after the status; Ticket 35 A6 (W21): payment follows delivery.
        assertThat(body.keySet()).containsExactly("id", "trackingNumber", "status", "cancellation", "paymentMethod",
                "placedAt", "lines", "summary", "delivery", "payment");
        for (var line : items(body, "lines"))
            assertThat(line.keySet()).containsExactly("name", "saleUnit", "quantity", "originalQuantity", "unitPrice",
                    "lineTotal");
        assertThat(object(body.get("summary")).keySet()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(object(body.get("delivery")).keySet())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        customerPayment(body.get("payment"));
        return body;
    }

    /**
     * Ticket 35 A6 (W21), widened by Ticket 36 A4: the customer {@code payment} shape shared by the account detail and
     * the tracked Order: exactly {@code paid} (null or a scale-2 amount), {@code refunded} (a scale-2 amount),
     * {@code canRequestRefund} (a boolean, false while nothing is paid or a request is open) and {@code refund} (null
     * or exactly the seven A4 keys, never an id, actor or source).
     */
    static void customerPayment(Object value) {
        var payment = object(value);
        assertThat(payment.keySet()).containsExactly("paid", "refunded", "canRequestRefund", "refund");
        Object paid = payment.get("paid");
        if (paid != null) assertThat(paid).isInstanceOf(String.class).asString().matches("\\d+\\.\\d{2}");
        assertThat(payment.get("refunded")).isInstanceOf(String.class).asString().matches("\\d+\\.\\d{2}");
        assertThat(payment.get("canRequestRefund")).isInstanceOf(Boolean.class);
        if (paid == null) assertThat(payment.get("canRequestRefund")).as("nothing paid").isEqualTo(false);
        if (payment.get("refund") != null) {
            var refund = object(payment.get("refund"));
            assertThat(refund.keySet()).containsExactly("state", "amount", "reason", "decisionReason", "requestedAt",
                    "earlierRejectionReason", "refundedOn");
            assertThat(refund.get("state")).isIn("REQUESTED", "APPROVED", "REJECTED", "REFUNDED");
            assertThat(refund.get("refundedOn") != null).as("refundedOn exactly when REFUNDED")
                    .isEqualTo("REFUNDED".equals(refund.get("state")));
            if ("REQUESTED".equals(refund.get("state")) || "APPROVED".equals(refund.get("state"))) {
                assertThat(payment.get("canRequestRefund")).as("a request is open").isEqualTo(false);
            }
            if ("APPROVED".equals(refund.get("state"))) {
                assertThat(refund.get("amount")).as("approved amount").isNotNull();
            }
            if ("REFUNDED".equals(refund.get("state"))) {
                assertThat(refund.get("amount")).as("refunded amount").isInstanceOf(String.class).asString()
                        .matches("\\d+\\.\\d{2}");
                assertThat(new BigDecimal((String) refund.get("amount"))).as("refund amount within refunded")
                        .isLessThanOrEqualTo(new BigDecimal((String) payment.get("refunded")));
            }
        }
    }

    static List<String> trackingNumbers(Map<String, Object> page) {
        return items(page, "items").stream().map(item -> (String) item.get("trackingNumber")).toList();
    }

    static List<String> ids(Map<String, Object> page) {
        return items(page, "items").stream().map(item -> (String) item.get("id")).toList();
    }
}
