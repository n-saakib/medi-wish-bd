package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 34 IT-34-01..03 on real PostgreSQL with Orders placed over HTTP. Staff read every guest and account Order by
 * status in pages of 20 (C1) and a detail built from the stored snapshot (C2); a confirm moves {@code PLACED} to
 * {@code CONFIRMED} once, with one audit row and an {@code ORDER_CONFIRMED} outbox row only for an account with an
 * email (C4); refused confirms write nothing (C5, C7); snapshots, review and payment stay as placed (C8, C9; Ticket
 * 42 widens payment, which stays not collected);
 * malformed input is bounded (C14); a closing owner's Order is still confirmed (4.5). Two concurrent confirms make one
 * transition and one email, also across a restart (C6, C12). The staff projection carries no customer profile and is
 * the same for Admin and Moderator (IT-34-04, C3); reads and confirms leave no Order data in the log (4.6). Who reaches
 * the routes, and that no other staff Order route exists, is in {@link RouteAccessIT}.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class StaffOrderIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    // Every Order of a case is fanned out and sent before the next case, so batch limits never meet old rows.
    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-34-01: C1
    @Test
    void staffSeeEveryOrderByStatusInPagesOfTwenty() throws Exception {
        var customer = notifications.customer(true);
        String confirmed = orderId(notifications.accountOrder(customer.actor()).tracking());
        for (int i = 0; i < 21; i++) notifications.accountOrder(customer.actor());
        notifications.guestOrder();                        // the newest, so the All tab's page 0 shows both types
        assertThat(checkout.staffConfirm(moderator, confirmed, Map.of("version", 0)).statusCode()).isEqualTo(200);

        for (String status : new String[]{null, "PLACED", "CONFIRMED"}) {
            long total = count(status);
            String filter = status == null ? "" : "status=" + status;
            for (int page = 0; page < 2; page++) {
                String query = "?" + filter + (filter.isEmpty() ? "" : "&") + "page=" + page;
                var answer = queue(checkout.staffQueue(moderator, query));
                assertThat(answer).as(query).containsEntry("page", page).containsEntry("size", 20)
                        .containsEntry("totalItems", (int) total);
                assertThat(items(answer, "items")).as(query).isEqualTo(stored(status, page));
                assertThat(checkout.staffQueue(admin, query).body()).as("Admin sees the same").isEqualTo(
                        checkout.staffQueue(moderator, query).body());
            }
            assertThat(queue(checkout.staffQueue(moderator, "?" + filter))).as("no page means page 0")
                    .isEqualTo(queue(checkout.staffQueue(moderator, "?" + filter + (filter.isEmpty() ? "" : "&")
                            + "page=0")));
            assertThat(queue(checkout.staffQueue(moderator, "?" + filter + (filter.isEmpty() ? "" : "&")
                    + "page=999999999"))).isEqualTo(Map.of("items", List.of(), "page", 999_999_999, "size", 20,
                    "totalItems", (int) total));
        }
        assertThat(count(null)).isGreaterThan(20);
        assertThat(count("PLACED")).isGreaterThan(20);
        assertThat(items(queue(checkout.staffQueue(moderator, "?status=CONFIRMED")), "items"))
                .extracting(item -> item.get("id")).contains(confirmed);
        assertThat(items(queue(checkout.staffQueue(moderator, "")), "items"))
                .extracting(item -> item.get("orderType")).contains("GUEST", "ACCOUNT");
    }

    // IT-34-01: C2, C4 (guest: no outbox row), C8, C9
    @Test
    void aGuestOrderIsConfirmedOnceWithItsSnapshotReviewAndPaymentKept() throws Exception {
        var medicine = checkout.listed("MEDICINE", "45.00", "50.00");
        api.edit(admin, medicine, Map.of("requireValidation", true));
        String equipment = checkout.product("12.50");
        var lines = List.of(line(medicine.get("id"), 2), line(equipment, 1));
        var address = CheckoutApi.address();
        var answer = object(CheckoutApi.placed(checkout.placeGuest(checkout.guest(),
                CheckoutApi.body(UUID.randomUUID(), lines, address, checkout.expectedTotal(lines))), 201, true)
                .get("order"));
        String tracking = (String) answer.get("trackingNumber");
        String id = orderId(tracking);

        var shown = detail(checkout.staffDetail(moderator, id));
        assertThat(shown).containsEntry("id", id).containsEntry("trackingNumber", tracking).containsEntry("version", 0)
                .containsEntry("orderType", "GUEST").containsEntry("status", "PLACED")
                .containsEntry("review", "PENDING")
                .containsEntry("payment", notCollected(object(answer.get("summary")).get("total")))
                .containsEntry("guestAccess", Map.of("credentialVersion", 1))
                .containsEntry("placedAt", answer.get("placedAt")).containsEntry("summary", withOriginalTotal(answer.get("summary")))
                .containsEntry("delivery", address)
                .containsEntry("history", List.of(entry("PLACED", (String) answer.get("placedAt"), null)));
        assertThat(items(shown, "lines")).isEqualTo(storedLines(id));
        assertThat(items(shown, "lines")).extracting(l -> l.get("requiresReview")).containsExactly(true, false);
        assertThat(checkout.staffDetail(admin, id).body()).as("Admin sees the same")
                .isEqualTo(checkout.staffDetail(moderator, id).body());
        var snapshot = snapshot(id);

        var confirm = checkout.staffConfirm(moderator, id, Map.of("version", 0));
        var confirmed = detail(confirm);
        var audit = audit(id);
        assertThat(audit).singleElement().satisfies(row -> {
            assertThat(row).containsEntry("from", "PLACED").containsEntry("to", "CONFIRMED")
                    .containsEntry("version", 1L).containsEntry("actor", moderator.userId().toString())
                    .containsEntry("requestId", confirm.headers().firstValue("X-Request-ID").orElseThrow());
        });
        assertThat(confirmed).containsEntry("version", 1).containsEntry("status", "CONFIRMED")
                .containsEntry("review", "PENDING").containsEntry("guestAccess", Map.of("credentialVersion", 1))
                .containsEntry("payment", notCollected(object(answer.get("summary")).get("total")))
                .containsEntry("history", List.of(entry("PLACED", (String) answer.get("placedAt"), null),
                        entry("CONFIRMED", (String) audit.getFirst().get("at"), moderator.username())));
        var unchanged = new LinkedHashMap<>(confirmed);
        unchanged.keySet().removeAll(List.of("version", "status", "history"));
        var before = new LinkedHashMap<>(shown);
        before.keySet().removeAll(List.of("version", "status", "history"));
        assertThat(unchanged).isEqualTo(before);
        assertThat(checkout.staffDetail(moderator, id).body()).isEqualTo(confirm.body());
        assertThat(snapshot(id)).as("C8: only status and version changed").isEqualTo(snapshot);
        assertThat(confirmations(id)).as("C4: no confirmation intent for a guest").isZero();
        assertThat(items(queue(checkout.staffQueue(moderator, "?status=CONFIRMED")), "items"))
                .filteredOn(item -> id.equals(item.get("id"))).singleElement()
                .satisfies(item -> assertThat(item).containsEntry("status", "CONFIRMED")
                        .containsEntry("review", "PENDING"));
    }

    // IT-34-01: C4 (account with and without an email), C5
    @Test
    void onlyAnAccountWithAnEmailGetsAConfirmationAndARepeatIsRefused() throws Exception {
        var withEmail = notifications.customer(true);
        String emailed = orderId(notifications.accountOrder(withEmail.actor()).tracking());
        var withoutEmail = notifications.customer(false);
        String silent = orderId(notifications.accountOrder(withoutEmail.actor()).tracking());

        var placed = rows();
        assertError(checkout.staffConfirm(admin, emailed, Map.of("version", 7)), 409, "STALE_UPDATE");
        assertThat(rows()).as("a wrong version on a Placed Order writes nothing").isEqualTo(placed);

        var confirmed = detail(checkout.staffConfirm(admin, emailed, Map.of("version", 0)));
        assertThat(confirmed).containsEntry("orderType", "ACCOUNT").containsEntry("status", "CONFIRMED")
                .containsEntry("version", 1).containsEntry("review", "NOT_REQUIRED").containsEntry("guestAccess", null);
        assertThat(object(items(confirmed, "history").get(1))).containsEntry("actor", admin.username());
        assertThat(confirmations(emailed)).isOne();
        assertThat(api.database().single("SELECT e.created_at = c.occurred_at FROM outbox_events e "
                + "JOIN order_status_changes c ON c.order_id = e.order_id WHERE e.order_id = ?::uuid "
                + "AND e.event_type = 'ORDER_CONFIRMED'", Boolean.class, emailed)).isTrue();
        assertThat(detail(checkout.staffConfirm(moderator, silent, Map.of("version", 0))))
                .containsEntry("status", "CONFIRMED");
        assertThat(confirmations(silent)).as("no email: no confirmation intent").isZero();
        assertThat(audit(silent)).hasSize(1);

        // C5: the current version of an Order that is no longer PLACED, and the version it was placed with.
        var rows = rows();
        for (int version : new int[]{1, 0}) {
            assertError(checkout.staffConfirm(moderator, emailed, Map.of("version", version)), 409, "STALE_UPDATE");
        }
        assertError(checkout.staffConfirm(moderator, silent, Map.of("version", 1)), 409, "STALE_UPDATE");
        assertThat(rows()).as("refused confirms write nothing").isEqualTo(rows);

        // Section 4.5: a closing owner's Order is still listed, read and confirmed.
        var closing = notifications.customer(true);
        String left = orderId(notifications.accountOrder(closing.actor()).tracking());
        assertThat(api.database().update("UPDATE users SET account_state = 'CLOSURE_REQUESTED' WHERE id = ?",
                closing.actor().userId())).isOne();
        try {
            assertThat(items(queue(checkout.staffQueue(moderator, "")), "items")).extracting(item -> item.get("id"))
                    .contains(left);
            assertThat(detail(checkout.staffDetail(moderator, left))).containsEntry("status", "PLACED");
            assertThat(detail(checkout.staffConfirm(moderator, left, Map.of("version", 0))))
                    .containsEntry("status", "CONFIRMED");
        } finally {
            api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", closing.actor().userId());
        }
    }

    // IT-34-01: C14 and D2
    @Test
    void malformedQueriesIdsAndBodiesAreBounded() throws Exception {
        String id = orderId(notifications.guestOrder().tracking());
        for (String bad : List.of("?status=placed", "?page=-1")) {
            assertError(checkout.staffQueue(moderator, bad), 400, "INVALID_REQUEST");
        }
        for (String path : List.of(UUID.randomUUID().toString(), id.toUpperCase(), "not-a-uuid", "notification-status",
                id.replace("-", ""))) {
            assertError(checkout.staffDetail(moderator, path), 404, "NOT_FOUND");
            assertError(checkout.staffConfirm(moderator, path, Map.of("version", 0)), 404, "NOT_FOUND");
        }
        var rows = rows();
        // order/StaffOrderRequestsTest has the other bad queries and bodies; RouteAccessIT has the media type.
        for (String body : List.of("{}", "{\"version\":0,\"status\":\"CONFIRMED\"}")) {
            assertError(checkout.staffConfirm(moderator, id, body), 400, "INVALID_REQUEST");
        }
        assertThat(rows()).as("refused confirms write nothing").isEqualTo(rows);
        assertThat(detail(checkout.staffDetail(moderator, id))).containsEntry("status", "PLACED");
    }

    // IT-34-02: C6, C12, and the restart case
    @Test
    void twoConcurrentConfirmsMakeOneTransitionAndOneEmailAlsoAcrossARestart() throws Exception {
        var customer = notifications.customer(true);
        String tracking = notifications.accountOrder(customer.actor()).tracking();
        String id = orderId(tracking);

        var start = new CountDownLatch(1);
        var answers = new ArrayList<HttpResponse<String>>();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (var actor : List.of(moderator, admin)) {
                futures.add(pool.submit(() -> {
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    return checkout.staffConfirm(actor, id, Map.of("version", 0));
                }));
            }
            start.countDown();
            for (var future : futures) answers.add(future.get(30, TimeUnit.SECONDS));
        }
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        assertError(answers.stream().filter(a -> a.statusCode() == 409).findFirst().orElseThrow(), 409,
                "STALE_UPDATE");
        assertThat(audit(id)).hasSize(1);
        assertThat(confirmations(id)).isOne();

        notifications.runOnce(t0());
        assertConfirmationEmail(tracking, customer.email());

        var later = notifications.customer(true);
        String laterTracking = notifications.accountOrder(later.actor()).tracking();
        notifications.runOnce(t0());                       // the placement messages go before the restart
        ControlledNotificationProviders.reset();
        assertThat(checkout.staffConfirm(moderator, orderId(laterTracking), Map.of("version", 0)).statusCode())
                .isEqualTo(200);
        api.restart(TODAY);
        assertThat(NotificationTestApi.deliveries(api.database(), laterTracking, "ORDER_CONFIRMED"))
                .as("still pending fan-out after the restart").isEmpty();
        notifications.runOnce(t0());
        assertConfirmationEmail(laterTracking, later.email());
        assertThat(ControlledNotificationProviders.calls()).hasSize(1);
    }

    // IT-34-03: C7
    @Test
    void aFailureAfterTheStatusUpdateRollsBackEveryWrite() throws Exception {
        var customer = notifications.customer(true);
        String id = orderId(notifications.accountOrder(customer.actor()).tracking());
        UUID seeded = UUID.randomUUID();
        api.database().update("INSERT INTO outbox_events (id, event_type, order_id, created_at) "
                + "VALUES (?, 'ORDER_CONFIRMED', ?::uuid, now())", seeded, id);
        try {
            var rows = rows();
            assertError(checkout.staffConfirm(moderator, id, Map.of("version", 0)), 500, "INTERNAL_ERROR");
            assertThat(rows()).as("status, version and audit rolled back").isEqualTo(rows);
            assertThat(audit(id)).isEmpty();
        } finally {
            api.database().update("DELETE FROM outbox_events WHERE id = ?", seeded);
        }
        assertThat(detail(checkout.staffConfirm(moderator, id, Map.of("version", 0))))
                .containsEntry("status", "CONFIRMED").containsEntry("version", 1);
    }

    // IT-34-04: C3
    @Test
    @Tag("regression")
    void theStaffProjectionCarriesNoCustomerProfileAndIsTheSameForAdmin() throws Exception {
        var customer = notifications.customer(true);
        var saved = CheckoutApi.address();
        saved.put("addressLine", "Saved " + PublicCatalogIT.token());
        var address = new LinkedHashMap<String, Object>();
        address.put("id", UUID.randomUUID());
        address.put("label", "Saved label " + PublicCatalogIT.token());
        address.putAll(saved);
        address.put("isDefault", true);
        assertThat(api.send("POST", OrderHistoryIT.ADDRESSES, customer.actor(), address).statusCode()).isEqualTo(201);
        var order = notifications.accountOrder(customer.actor());
        var other = notifications.accountOrder(customer.actor());
        String id = orderId(order.tracking());

        var secrets = new ArrayList<String>(List.of(customer.actor().userId().toString(), customer.actor().username(),
                customer.email(), (String) address.get("label"), (String) saved.get("addressLine"), other.tracking(),
                orderId(other.tracking())));
        secrets.addAll(api.database().query("SELECT placement_id::text, request_fingerprint FROM orders WHERE id = ?::uuid",
                row -> List.of(row.getString(1), row.getString(2)), id).getFirst());
        if (!customer.mobile().equals(order.mobile())) secrets.add(customer.mobile());

        var read = checkout.staffDetail(moderator, id);
        assertThat(detail(read)).containsEntry("orderType", "ACCOUNT")
                .containsEntry("delivery", object(order.body().get("address")));
        assertOmits(read, secrets);
        assertThat(checkout.staffDetail(admin, id).body()).isEqualTo(read.body());
        var page = checkout.staffQueue(moderator, "");
        queue(page);
        assertOmits(page, List.of(customer.actor().userId().toString(), customer.actor().username(), customer.email()));
        assertThat(checkout.staffQueue(admin, "").body()).isEqualTo(page.body());

        var confirmed = checkout.staffConfirm(admin, id, Map.of("version", 0));
        assertThat(detail(confirmed)).containsEntry("status", "CONFIRMED");
        assertOmits(confirmed, secrets);
        assertThat(checkout.staffDetail(moderator, id).body()).isEqualTo(confirmed.body());
    }

    // IT-34-04: 4.6
    @Test
    @Tag("regression")
    void readsAndConfirmsLeaveNoOrderDataInTheLog(CapturedOutput output) throws Exception {
        var guest = notifications.guestOrder();
        String id = orderId(guest.tracking());
        var shown = detail(checkout.staffDetail(moderator, id));
        queue(checkout.staffQueue(moderator, "?status=PLACED"));
        assertError(checkout.staffQueue(moderator, "?status=" + guest.tracking()), 400, "INVALID_REQUEST");
        assertError(checkout.staffDetail(moderator, guest.tracking()), 404, "NOT_FOUND");
        assertError(checkout.staffConfirm(moderator, id, Map.of("version", 7)), 409, "STALE_UPDATE");
        assertThat(detail(checkout.staffConfirm(moderator, id, Map.of("version", 0)))).containsEntry("status",
                "CONFIRMED");
        assertError(checkout.staffConfirm(moderator, id, Map.of("version", 0)), 409, "STALE_UPDATE");

        var secrets = new ArrayList<String>(List.of(id, guest.tracking()));
        object(shown.get("delivery")).values().forEach(value -> secrets.add((String) value));
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private void assertConfirmationEmail(String tracking, String email) throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), tracking, "ORDER_CONFIRMED");
        assertThat(deliveries).as("one EMAIL delivery, no SMS").singleElement().satisfies(delivery -> {
            assertThat(delivery.channel()).isEqualTo("EMAIL");
            assertThat(delivery.state()).isEqualTo("SENT");
            assertThat(delivery.attempts()).isOne();
        });
        assertThat(ControlledNotificationProviders.calls(deliveries.getFirst().dedupeKey())).singleElement()
                .satisfies(call -> {
                    assertThat(call.channel()).isEqualTo("EMAIL");
                    assertThat(call.recipient()).isEqualTo(email);
                    assertThat(call.subject()).isEqualTo("Your Medi Wish order " + tracking + " is confirmed");
                    assertThat(call.text()).isEqualTo("Medi Wish: your order " + tracking
                            + " is confirmed and is being prepared for delivery.");
                });
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    private long count(String status) throws Exception {
        return status == null ? api.database().single("SELECT count(*) FROM orders", Long.class)
                : api.database().single("SELECT count(*) FROM orders WHERE status = ?", Long.class, status);
    }

    /** The queue items the stored rows should produce, in the D10 order; review as Ticket 37 D2 derives it. */
    private List<Map<String, Object>> stored(String status, int page) throws Exception {
        String direction = "PLACED".equals(status) ? "ASC" : "DESC";
        String where = status == null ? "" : "WHERE o.status = '" + status + "' ";
        return api.database().query("SELECT o.id::text, o.tracking_number, o.placed_at, o.customer_user_id IS NULL, "
                + "o.status, EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation), "
                + "o.payment_method, o.original_total::text, "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'), "
                + "EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED' "
                + "AND r.contents_revision = o.contents_revision), "
                + "o.status IN ('OUT_FOR_DELIVERY', 'FAILED_DELIVERY') AND EXISTS (SELECT 1 FROM cancellation_requests "
                + "c WHERE c.order_id = o.id) FROM orders o " + where
                + "ORDER BY o.placed_at " + direction + ", o.id " + direction + " LIMIT 20 OFFSET " + page * 20, row -> {
                    var item = new LinkedHashMap<String, Object>();
                    item.put("id", row.getString(1));
                    item.put("trackingNumber", row.getString(2));
                    item.put("placedAt", row.getObject(3, OffsetDateTime.class).toInstant().toString());
                    item.put("orderType", row.getBoolean(4) ? "GUEST" : "ACCOUNT");
                    item.put("status", row.getString(5));
                    item.put("cancellationRequested", row.getBoolean(11));
                    item.put("review", !row.getBoolean(6) ? "NOT_REQUIRED" : row.getBoolean(9) ? "REJECTED"
                            : row.getBoolean(10) ? "APPROVED" : "PENDING");
                    item.put("paymentMethod", row.getString(7));
                    item.put("total", row.getString(8));
                    return (Map<String, Object>) item;
                });
    }

    /** Ticket 39: the placement answer's summary has four keys; an unrevised Order's staff summary adds its total. */
    private static Map<String, Object> withOriginalTotal(Object placed) {
        var summary = new LinkedHashMap<>(object(placed));
        summary.put("originalTotal", summary.get("total"));
        return summary;
    }

    /** The stored lines as the staff detail shows an unrevised Order's: current equals original. */
    private List<Map<String, Object>> storedLines(String id) throws Exception {
        return api.database().query("SELECT line_number, name, generic_name, sale_unit, quantity, unit_price::text, "
                + "line_total::text, require_validation FROM order_lines WHERE order_id = ?::uuid ORDER BY line_number",
                row -> {
                    var line = new LinkedHashMap<String, Object>();
                    line.put("line", row.getInt(1));
                    line.put("name", row.getString(2));
                    line.put("genericName", row.getString(3));
                    line.put("saleUnit", row.getString(4));
                    line.put("quantity", row.getInt(5));
                    line.put("originalQuantity", row.getInt(5));
                    line.put("unitPrice", row.getString(6));
                    line.put("lineTotal", row.getString(7));
                    line.put("originalLineTotal", row.getString(7));
                    line.put("requiresReview", row.getBoolean(8));
                    return (Map<String, Object>) line;
                }, id);
    }

    /** The Order's row without status and version, and its lines: what a confirm must never change. */
    private List<String> snapshot(String id) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT (to_jsonb(r) - 'status' - 'version')::text "
                + "FROM orders r WHERE id = ?::uuid", row -> row.getString(1), id));
        rows.addAll(api.database().query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> row.getString(1), id));
        return rows;
    }

    /** Every Ticket 25 row plus every audit row: equal values mean nothing was written. */
    private List<String> rows() throws Exception {
        var rows = new ArrayList<>(checkout.fingerprint());
        rows.addAll(api.database().query("SELECT r::text FROM order_status_changes r ORDER BY r::text",
                row -> row.getString(1)));
        return rows;
    }

    private List<Map<String, Object>> audit(String id) throws Exception {
        return api.database().query("SELECT from_status, to_status, order_version, actor_user_id::text, request_id, "
                + "occurred_at FROM order_status_changes WHERE order_id = ?::uuid ORDER BY order_version", row -> {
                    var audit = new LinkedHashMap<String, Object>();
                    audit.put("from", row.getString(1));
                    audit.put("to", row.getString(2));
                    audit.put("version", row.getLong(3));
                    audit.put("actor", row.getString(4));
                    audit.put("requestId", row.getString(5));
                    audit.put("at", row.getObject(6, OffsetDateTime.class).toInstant().toString());
                    return (Map<String, Object>) audit;
                }, id);
    }

    private long confirmations(String id) throws Exception {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_CONFIRMED'", Long.class, id);
    }

    private static Map<String, Object> entry(String status, String at, String actor) {
        var entry = new LinkedHashMap<String, Object>();
        entry.put("status", status);
        entry.put("at", at);
        entry.put("actor", actor);
        entry.put("note", null);
        entry.put("byCustomer", false);
        return entry;
    }

    /**
     * A {@code 200} queue page: exactly the contract keys, each item exactly its nine keys (Ticket 43 D10 adds
     * {@code cancellationRequested} after {@code status}).
     */
    static Map<String, Object> queue(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("queue status").isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("items", "page", "size", "totalItems");
        for (var item : items(body, "items")) {
            assertThat(item.keySet()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                    "cancellationRequested", "review", "paymentMethod", "total");
            assertThat(item.get("cancellationRequested")).isInstanceOf(Boolean.class);
            assertThat((String) item.get("trackingNumber")).matches(TRACKING);
        }
        return body;
    }

    /**
     * Ticket 42 C4 widened by Ticket 35 A7 (W21): the {@code payment} of an Order with no recorded collection and the
     * payable {@code total}, viewed by staff who did not place it. A LinkedHashMap: 12 pairs and a null value.
     */
    static Map<String, Object> notCollected(Object total) {
        var payment = new LinkedHashMap<String, Object>();
        payment.put("method", "COD");
        payment.put("state", "NOT_COLLECTED");
        payment.put("payable", total);
        payment.put("collected", "0.00");
        payment.put("excess", "0.00");
        payment.put("collections", List.of());
        payment.put("refunded", "0.00");
        payment.put("openRefund", "0.00");
        payment.put("refundable", "0.00");
        payment.put("minApproval", null);
        payment.put("ownOrder", false);
        payment.put("refunds", List.of());
        return payment;
    }

    /** A {@code 200} detail: exactly the contract keys at every level. */
    static Map<String, Object> detail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("detail status").isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        // Ticket 45 adds guestAccess; its position among the keys is the implementation's, so the set is exact.
        // Ticket 37 adds reviews (the recorded review decisions); Ticket 40 adds deliveryPerson and assignments.
        assertThat(body.keySet()).containsExactlyInAnyOrder("id", "trackingNumber", "version", "revision",
                "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history",
                "revisions", "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
        if (body.get("deliveryPerson") != null) {
            assertThat(object(body.get("deliveryPerson")).keySet()).containsExactly("username", "eligible");
            assertThat(object(body.get("deliveryPerson")).get("eligible")).isInstanceOf(Boolean.class);
        }
        for (var entry : items(body, "assignments")) {
            assertThat(entry.keySet()).containsExactly("deliveryPerson", "at", "actor");
        }
        if ("GUEST".equals(body.get("orderType"))) {
            assertThat(object(body.get("guestAccess")).keySet()).containsExactly("credentialVersion");
            assertThat(object(body.get("guestAccess")).get("credentialVersion")).isInstanceOf(Integer.class);
        } else assertThat(body.get("guestAccess")).isNull();
        assertThat((String) body.get("trackingNumber")).matches(TRACKING);
        // Ticket 42 C4: payment carries the payable total, the derived figures and the collection history;
        // Ticket 35 A7 (W21) appends the refund figures, the review floor, ownOrder and the requests.
        var payment = object(body.get("payment"));
        assertThat(payment.keySet()).containsExactly("method", "state", "payable", "collected", "excess",
                "collections", "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
        assertThat(payment.get("payable")).isEqualTo(object(body.get("summary")).get("total"));
        for (var entry : items(payment, "collections")) {
            assertThat(entry.keySet()).containsExactly("amount", "collectedAt", "recordedAt", "actor", "note",
                    "voidedAt", "voidedBy", "voidReason");
        }
        for (var line : items(body, "lines")) {
            assertThat(line.keySet()).containsExactly("line", "name", "genericName", "saleUnit", "quantity",
                    "originalQuantity", "unitPrice", "lineTotal", "originalLineTotal", "requiresReview");
        }
        assertThat(object(body.get("summary")).keySet()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(object(body.get("delivery")).keySet())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        // Ticket 41 D11: each history entry carries the failed attempt's note, null for every other status but a
        // Ticket 38 staff cancellation (its reason; ManualReviewTestApi.detail reads cancelled Orders through here);
        // Ticket 38 D17 adds byCustomer.
        for (var entry : items(body, "history")) {
            assertThat(entry.keySet()).containsExactly("status", "at", "actor", "note", "byCustomer");
            if (!"CANCELLED".equals(entry.get("status"))) {
                assertThat(entry.get("note") == null).isEqualTo(!"FAILED_DELIVERY".equals(entry.get("status")));
            }
        }
        for (var entry : items(body, "reviews")) {
            assertThat(entry.keySet()).containsExactly("decision", "contentsRevision", "at", "actor", "reason");
        }
        return body;
    }
}
