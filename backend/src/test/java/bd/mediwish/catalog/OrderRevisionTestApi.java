package bd.mediwish.catalog;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 shared IT helper (e2e plan sections 4 and 5): the {@code revisionProducts()} seeder, the revise command as
 * an actor, the exact revised staff, customer and guest projections (implementation plan sections 4.2 and 4.3), a
 * money oracle computed from the accepted {@code order_lines} snapshot (never from production code or current prices),
 * the Order builders, SQL readers for the revision records and an Order-row blocker on its own JDBC connection.
 * Everything goes through the real HTTP API and real PostgreSQL; no production type is used, so the ITs compile before
 * the Ticket 39 implementation exists. Agreement notes are synthetic and are asserted by equality only, never printed.
 */
final class OrderRevisionTestApi {
    /** The staff detail's top-level keys: the Ticket 34 to 45 set plus {@code revision} and {@code revisions}. */
    static final List<String> STAFF_KEYS = List.of("id", "trackingNumber", "version", "revision", "orderType", "status",
            "review", "payment", "placedAt", "lines", "summary", "delivery", "history", "revisions", "reviews",
            "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
    /** Section 4.2: a staff line. */
    static final List<String> STAFF_LINE_KEYS = List.of("line", "name", "genericName", "saleUnit", "quantity",
            "originalQuantity", "unitPrice", "lineTotal", "originalLineTotal", "requiresReview");
    /** Section 4.2: the staff and customer summary. */
    static final List<String> SUMMARY_KEYS = List.of("items", "saving", "deliveryFee", "total", "originalTotal");
    static final List<String> REVISION_KEYS = List.of("revision", "at", "actor", "note", "changes");
    static final List<String> CHANGE_KEYS = List.of("line", "from", "to");
    /** Section 4.3: a customer or guest line. */
    static final List<String> CUSTOMER_LINE_KEYS = List.of("name", "saleUnit", "quantity", "originalQuantity",
            "unitPrice", "lineTotal");
    /** Keys a customer or guest answer never carries at any depth (A3, D14), on top of Ticket 38's list. */
    static final List<String> CUSTOMER_FORBIDDEN_KEYS = List.of("version", "reason", "note", "actor", "cutoff",
            "byCustomer", "history", "reviews", "deliveryPerson", "assignments", "revision", "revisions", "changes",
            "requestId", "request_id", "occurredAt", "orderVersion");
    static final String PACK_UNIT = "Strip of 10 tablets";
    static final String FLAGGED_UNIT = "Box of 20 capsules";
    static final BigDecimal PACK_UNIT_PRICE = new BigDecimal("27.00");
    static final BigDecimal PACK_UNIT_SAVING = new BigDecimal("3.00");
    static final BigDecimal PLAIN_UNIT_PRICE = new BigDecimal("12.50");
    static final BigDecimal FLAGGED_UNIT_PRICE = new BigDecimal("45.00");

    private final CancellationTestApi cancellation;
    private final DeliveryOutcomeTestApi outcomes;
    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;

    OrderRevisionTestApi(CancellationTestApi cancellation) {
        this.cancellation = cancellation;
        this.outcomes = cancellation.outcomes();
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.checkout = review.checkout();
        this.api = checkout.api();
    }

    CancellationTestApi cancellation() { return cancellation; }

    // ---- Products (section 4) ----

    /**
     * The three revision Products, each call in a fresh Category (not {@code CheckoutApi}'s shared shelf) so a Category
     * Discount or catalog edit never reaches another test's Products.
     */
    record Products(UUID categoryId, Map<String, Object> packView, Map<String, Object> flaggedView,
                    Map<String, Object> plainView, Map<String, Object> discount) {
        String pack() { return (String) packView.get("id"); }
        String flagged() { return (String) flaggedView.get("id"); }
        String plain() { return (String) plainView.get("id"); }
    }

    Products revisionProducts() throws Exception {
        var admin = checkout.admin();
        var category = PublicCatalogIT.category(api, admin, "Revision shelf " + token());
        UUID categoryId = id(category);
        var pack = PublicCatalogIT.listed(api, admin, "MEDICINE", categoryId,
                Map.of("name", "Synthetic revision pack " + token(), "saleUnit", PACK_UNIT), "30.00");
        var discount = api.discount(admin, "PRODUCT", id(pack), "PERCENTAGE", "10", TODAY, null);
        var flagged = PublicCatalogIT.listed(api, admin, "MEDICINE", categoryId,
                Map.of("name", "Synthetic revision flagged " + token(), "saleUnit", FLAGGED_UNIT,
                        "requireValidation", true), "45.00");
        var plain = PublicCatalogIT.listed(api, admin, "EQUIPMENT", categoryId,
                Map.of("name", "Synthetic revision plain " + token()), "12.50");
        return new Products(categoryId, pack, flagged, plain, discount);
    }

    // ---- Order builders ----

    /** The I1 Order: {@code pack} x 3 then {@code plain} x 1 (a guest Order when {@code customer} is null). */
    ManualReviewTestApi.Placed threePackOrder(Products products, CatalogTestApi.Actor customer) throws Exception {
        return review.place(customer, line(products.pack(), 3), line(products.plain(), 1));
    }

    /** {@code flagged} x 2 then {@code pack} x 2. */
    ManualReviewTestApi.Placed flaggedMixedOrder(Products products, CatalogTestApi.Actor customer) throws Exception {
        return review.place(customer, line(products.flagged(), 2), line(products.pack(), 2));
    }

    /** M or A confirms at the current version; asserts {@code 200}. */
    void confirm(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order) throws Exception {
        assertThat(checkout.staffConfirm(staff, order.id(), Map.of("version", review.version(order.id())))
                .statusCode()).as("confirm").isEqualTo(200);
    }

    /** The Order's flagged review is approved at the current version; asserts {@code 200}. */
    void approve(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order) throws Exception {
        assertThat(review.approve(staff, order.id(), review.version(order.id())).statusCode()).as("approve")
                .isEqualTo(200);
    }

    /** Confirms, (approves when {@code approve}), then readies for {@code assignee}; returns the ready Order. */
    DispatchTestApi.Ready ready(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order,
                                DispatchTestApi.Person assignee, boolean approve) throws Exception {
        if (approve) approve(staff, order);
        confirm(staff, order);
        return dispatch.markReady(order, staff, assignee);
    }

    /**
     * A {@code threePackOrder} in {@code status} ({@code OUT_FOR_DELIVERY}, {@code FAILED_DELIVERY}, {@code DELIVERED}
     * or {@code RETURNED}) through the real routes, so a valid reduction of {@code pack} on it is refused for the
     * status alone. Asserts the end state.
     */
    ManualReviewTestApi.Placed threePackIn(String status, Products products, CatalogTestApi.Actor customer,
                                           CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        var order = threePackOrder(products, customer);
        ready(staff, order, assignee, false);
        dispatch.pickedUp(assignee, order.id());
        switch (status) {
            case DispatchTestApi.OUT -> { }
            case DeliveryOutcomeTestApi.FAILED ->
                    outcomes.markFailed(assignee, order.id(), DeliveryOutcomeTestApi.NOTE);
            case DeliveryOutcomeTestApi.DELIVERED -> assertThat(outcomes.delivered(assignee.session(), order.id(),
                    review.version(order.id())).statusCode()).as("delivered").isEqualTo(200);
            case DeliveryOutcomeTestApi.RETURNED -> {
                outcomes.markFailed(assignee, order.id(), DeliveryOutcomeTestApi.NOTE);
                assertThat(outcomes.returned(staff, order.id(), review.version(order.id())).statusCode())
                        .as("returned").isEqualTo(200);
            }
            default -> throw new IllegalArgumentException("Unknown status");
        }
        assertThat(cancellation.storedStatus(order.id())).as("built status").isEqualTo(status);
        return order;
    }

    // ---- Commands ----

    /** One change entry: exactly {@code line} and {@code quantity}, in contract order. */
    static Map<String, Object> change(Object line, Object quantity) {
        var change = new LinkedHashMap<String, Object>();
        change.put("line", line);
        change.put("quantity", quantity);
        return change;
    }

    /** The revise body: exactly {@code version}, {@code changes} and {@code note}, in contract order. */
    static Map<String, Object> body(Object version, Object changes, Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("changes", changes);
        body.put("note", note);
        return body;
    }

    /** Synthetic agreement note text (never real customer data). */
    static String syntheticAgreementNote() { return "Synthetic agreement: customer agreed by phone " + token(); }

    static String route(Object orderId) { return STAFF_ORDERS + "/" + orderId + "/revise"; }

    /** The raw revise, body as given (a Map, or a String sent byte for byte). */
    HttpResponse<String> revise(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", route(orderId), actor, body);
    }

    HttpResponse<String> revise(CatalogTestApi.Actor actor, Object orderId, long version,
                                List<Map<String, Object>> changes, String note) throws Exception {
        return revise(actor, orderId, body(version, changes, note));
    }

    /** The changes of {@code {line: quantity}} pairs, in line order. */
    static List<Map<String, Object>> changes(Map<Integer, Integer> pairs) {
        var list = new ArrayList<Map<String, Object>>();
        new TreeMap<>(pairs).forEach((line, quantity) -> list.add(change(line, quantity)));
        return list;
    }

    /** One pair as a map, for readable call sites. */
    static Map<Integer, Integer> to(int line, int quantity) { return Map.of(line, quantity); }

    static Map<Integer, Integer> to(int line, int quantity, int otherLine, int otherQuantity) {
        return Map.of(line, quantity, otherLine, otherQuantity);
    }

    /** The staff revises at the current version with a fresh note; asserts {@code 200}, version +1, the exact shape. */
    Map<String, Object> revised(CatalogTestApi.Actor staff, String orderId, Map<Integer, Integer> pairs)
            throws Exception {
        long version = review.version(orderId);
        String note = syntheticAgreementNote();
        var shown = staffDetail(revise(staff, orderId, version, changes(pairs), note));
        assertThat(shown).containsEntry("version", (int) version + 1);
        var last = items(shown, "revisions").getLast();
        assertThat(last).containsEntry("note", note).containsEntry("actor", username(staff));
        return shown;
    }

    /**
     * A refusal: the revise answers {@code status}/{@code code}, and nothing is written (every written row, the
     * version, the accepted money fingerprint and the notice count are unchanged).
     */
    void refused(CatalogTestApi.Actor staff, String orderId, Object body, int status, String code) throws Exception {
        var before = written(orderId);
        long version = review.version(orderId);
        var fingerprint = review.moneyFingerprint(orderId);
        long events = revisionEvents(orderId);
        assertError(revise(staff, orderId, body), status, code);
        assertThat(written(orderId)).as("rows written by a refused revision").isEqualTo(before);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(review.moneyFingerprint(orderId)).isEqualTo(fingerprint);
        assertThat(revisionEvents(orderId)).isEqualTo(events);
    }

    /** {@link #refused} for a valid-shape body: {@code {version, changes, note}} at the Order's current version. */
    void refusedNow(CatalogTestApi.Actor staff, String orderId, List<Map<String, Object>> changes, int status,
                    String code) throws Exception {
        refused(staff, orderId, body(review.version(orderId), changes, syntheticAgreementNote()), status, code);
    }

    /**
     * The pickup gate is closed at the Order's current version: the assignee's Ready item shows
     * {@code pickupAllowed: false}, the pickup answers {@code 409}, and nothing is written.
     */
    void pickupGateClosed(DispatchTestApi.Person assignee, String orderId) throws Exception {
        long version = review.version(orderId);
        assertThat(dispatch.item(assignee.session(), DispatchTestApi.READY, orderId))
                .containsEntry("pickupAllowed", false).containsEntry("version", (int) version);
        var before = written(orderId);
        Integer dispatched = dispatch.dispatchedRevision(orderId);
        assertError(dispatch.pickup(assignee.session(), orderId, version), 409, "STALE_UPDATE");
        assertThat(written(orderId)).isEqualTo(before);
        assertThat(dispatch.dispatchedRevision(orderId)).isEqualTo(dispatched);
        assertThat(review.version(orderId)).isEqualTo(version);
    }

    /** The username the staff view shows for the actor. */
    String username(CatalogTestApi.Actor actor) throws SQLException {
        return api.database().single("SELECT username FROM users WHERE id = ?", String.class, actor.userId());
    }

    /** {@code revisedOrder}: the Order, its id and version after a stored revision (asserted by a revision row). */
    record Revised(ManualReviewTestApi.Placed order, long version, Map<String, Object> detail) {
        String id() { return order.id(); }
    }

    Revised revisedOrder(CatalogTestApi.Actor staff, ManualReviewTestApi.Placed order, Map<Integer, Integer> pairs)
            throws Exception {
        long before = revisionNumber(order.id());
        var shown = revised(staff, order.id(), pairs);
        assertThat(revisionNumber(order.id())).isEqualTo(before + 1);
        return new Revised(order, review.version(order.id()), shown);
    }

    // ---- Projections ----

    /**
     * A {@code 200} revised staff detail: the exact key sets of section 4.2 (revision after version, revisions after
     * history), the current line invariants, the revision entries, and {@code payment.payable == summary.total}.
     */
    static Map<String, Object> staffDetail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("staff detail status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrderElementsOf(STAFF_KEYS);
        var order = new ArrayList<>(body.keySet());
        assertThat(order.indexOf("revision")).as("revision after version").isGreaterThan(order.indexOf("version"));
        assertThat(order.indexOf("revisions")).as("revisions after history").isGreaterThan(order.indexOf("history"));
        assertThat((String) body.get("trackingNumber")).matches(TRACKING);
        int revision = (Integer) body.get("revision");
        var revisions = items(body, "revisions");
        assertThat(revision).isBetween(1, 21);
        assertThat(revisions).hasSize(revision - 1).hasSizeLessThanOrEqualTo(20);
        int expected = 2;
        for (var entry : revisions) {
            assertThat(entry.keySet()).containsExactlyElementsOf(REVISION_KEYS);
            assertThat(entry.get("revision")).isEqualTo(expected++);
            Instant.parse((String) entry.get("at"));
            if (entry.get("actor") != null) assertThat(entry.get("actor")).isInstanceOf(String.class);
            assertThat((String) entry.get("note")).isNotBlank().hasSizeLessThanOrEqualTo(500);
            var changes = items(entry, "changes");
            assertThat(changes).isNotEmpty().hasSizeLessThanOrEqualTo(50);
            int previous = 0;
            for (var change : changes) {
                assertThat(change.keySet()).containsExactlyElementsOf(CHANGE_KEYS);
                assertThat((Integer) change.get("line")).isGreaterThan(previous);
                previous = (Integer) change.get("line");
                assertThat((Integer) change.get("to")).isLessThan((Integer) change.get("from"));
            }
        }
        BigDecimal items = BigDecimal.ZERO;
        for (var line : items(body, "lines")) {
            assertThat(line.keySet()).containsExactlyElementsOf(STAFF_LINE_KEYS);
            int quantity = (Integer) line.get("quantity");
            int original = (Integer) line.get("originalQuantity");
            assertThat(quantity).isBetween(0, original);
            if (quantity == 0) assertThat(line.get("lineTotal")).isEqualTo("0.00");
            items = items.add(money(line.get("lineTotal")));
            assertThat(money(line.get("lineTotal"))).isEqualByComparingTo(
                    money(line.get("unitPrice")).multiply(BigDecimal.valueOf(quantity)));
            assertThat(money(line.get("originalLineTotal"))).isEqualByComparingTo(
                    money(line.get("unitPrice")).multiply(BigDecimal.valueOf(original)));
        }
        var summary = object(body.get("summary"));
        assertThat(summary.keySet()).containsExactlyElementsOf(SUMMARY_KEYS);
        assertThat(money(summary.get("items"))).isEqualByComparingTo(items);
        assertThat(money(summary.get("total"))).isEqualByComparingTo(items.add(money(summary.get("deliveryFee"))));
        assertThat(money(summary.get("originalTotal"))).isGreaterThanOrEqualTo(money(summary.get("total")));
        assertThat(object(body.get("payment")).get("payable")).isEqualTo(summary.get("total"));
        return body;
    }

    /** A {@code 200} account detail with section 4.3's line and summary keys and no forbidden key at any depth. */
    static Map<String, Object> accountDetail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("account detail status").isEqualTo(200);
        var body = json(response);
        assertThat(body.keySet()).containsExactlyElementsOf(CancellationTestApi.ACCOUNT_KEYS);
        return customerShape(response, body);
    }

    /** A {@code 200} guest {@code TrackedOrder}: the account keys without {@code id}. */
    static Map<String, Object> tracked(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("tracked order status").isEqualTo(200);
        var body = json(response);
        assertThat(body.keySet()).containsExactlyElementsOf(CancellationTestApi.TRACKED_KEYS);
        return customerShape(response, body);
    }

    private static Map<String, Object> customerShape(HttpResponse<String> response, Map<String, Object> body) {
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        BigDecimal items = BigDecimal.ZERO;
        for (var line : items(body, "lines")) {
            assertThat(line.keySet()).containsExactlyElementsOf(CUSTOMER_LINE_KEYS);
            int quantity = (Integer) line.get("quantity");
            assertThat(quantity).isBetween(0, (Integer) line.get("originalQuantity"));
            if (quantity == 0) assertThat(line.get("lineTotal")).isEqualTo("0.00");
            items = items.add(money(line.get("lineTotal")));
        }
        var summary = object(body.get("summary"));
        assertThat(summary.keySet()).containsExactlyElementsOf(SUMMARY_KEYS);
        assertThat(money(summary.get("items"))).isEqualByComparingTo(items);
        assertThat(money(summary.get("total"))).isEqualByComparingTo(items.add(money(summary.get("deliveryFee"))));
        assertThat(DispatchTestApi.keys(body)).as("customer-forbidden keys")
                .doesNotContainAnyElementsOf(CUSTOMER_FORBIDDEN_KEYS);
        return body;
    }

    /** The owner's account detail, or the guest's tracked Order after a fresh lookup. */
    Map<String, Object> customerView(ManualReviewTestApi.Placed order) throws Exception {
        return order.guest() ? tracked(checkout.trackedOrder(cancellation.open(order)))
                : accountDetail(checkout.detail(order.customer(), order.id()));
    }

    /** The staff detail of the Order, validated. */
    Map<String, Object> staffView(CatalogTestApi.Actor staff, String orderId) throws Exception {
        return staffDetail(checkout.staffDetail(staff, orderId));
    }

    /** The {@code total} the account history list shows for the Order. */
    String historyTotal(CatalogTestApi.Actor customer, String orderId) throws Exception {
        var page = json(checkout.history(customer, ""));
        return items(page, "items").stream().filter(item -> orderId.equals(item.get("id"))).findFirst()
                .map(item -> (String) item.get("total")).orElseThrow();
    }

    // ---- Money oracle: from the accepted snapshot only ----

    /** One accepted {@code order_lines} row. */
    record Accepted(int line, String itemId, int quantity, BigDecimal unitPrice, BigDecimal unitSaving,
                    boolean flagged) {}

    /** The Order's accepted lines in line order. */
    List<Accepted> accepted(String orderId) throws SQLException {
        return api.database().query("SELECT line_number, item_id::text, quantity, unit_price, unit_saving, "
                + "require_validation FROM order_lines WHERE order_id = ?::uuid ORDER BY line_number",
                row -> new Accepted(row.getInt(1), row.getString(2), row.getInt(3), row.getBigDecimal(4),
                        row.getBigDecimal(5), row.getBoolean(6)), orderId);
    }

    /** The accepted line number of a Product in the Order. */
    int lineOf(String orderId, String productId) throws SQLException {
        return accepted(orderId).stream().filter(line -> productId.equals(line.itemId())).findFirst().orElseThrow()
                .line();
    }

    /** The oracle's figures for one set of current quantities. */
    record Totals(BigDecimal items, BigDecimal saving, BigDecimal fee, BigDecimal total) {
        String itemsText() { return text(items); }
        String savingText() { return text(saving); }
        String totalText() { return text(total); }
    }

    /** Items = sum of accepted unit price x quantity; saving likewise; the fee is kept; payable = items + fee. */
    Totals expected(String orderId, Map<Integer, Integer> current) throws SQLException {
        BigDecimal items = BigDecimal.ZERO;
        BigDecimal saving = BigDecimal.ZERO;
        for (var line : accepted(orderId)) {
            int quantity = current.getOrDefault(line.line(), line.quantity());
            items = items.add(line.unitPrice().multiply(BigDecimal.valueOf(quantity)));
            saving = saving.add(line.unitSaving().multiply(BigDecimal.valueOf(quantity)));
        }
        BigDecimal fee = api.database().single("SELECT delivery_fee FROM orders WHERE id = ?::uuid", BigDecimal.class,
                orderId);
        return new Totals(items, saving, fee, items.add(fee));
    }

    /** The accepted quantities by line. */
    Map<Integer, Integer> acceptedQuantities(String orderId) throws SQLException {
        var map = new TreeMap<Integer, Integer>();
        accepted(orderId).forEach(line -> map.put(line.line(), line.quantity()));
        return map;
    }

    /** {@code current} over the accepted quantities (lines not named keep theirs). */
    Map<Integer, Integer> quantities(String orderId, Map<Integer, Integer> current) throws SQLException {
        var map = acceptedQuantities(orderId);
        map.putAll(current);
        return map;
    }

    /**
     * Asserts a staff detail shows exactly the oracle's figures for {@code current} quantities (lines not named keep
     * their accepted quantity): current and original line figures, items, saving, fee, total and original total.
     */
    void assertRevised(Map<String, Object> detail, String orderId, Map<Integer, Integer> current) throws SQLException {
        var totals = expected(orderId, current);
        var accepted = accepted(orderId);
        var lines = items(detail, "lines");
        assertThat(lines).hasSameSizeAs(accepted);
        for (var line : accepted) {
            var shown = lines.stream().filter(l -> l.get("line").equals(line.line())).findFirst().orElseThrow();
            int quantity = current.getOrDefault(line.line(), line.quantity());
            assertThat(shown).containsEntry("quantity", quantity).containsEntry("originalQuantity", line.quantity())
                    .containsEntry("unitPrice", text(line.unitPrice()))
                    .containsEntry("lineTotal", text(line.unitPrice().multiply(BigDecimal.valueOf(quantity))))
                    .containsEntry("originalLineTotal",
                            text(line.unitPrice().multiply(BigDecimal.valueOf(line.quantity()))));
        }
        var summary = object(detail.get("summary"));
        assertThat(summary).containsEntry("items", totals.itemsText()).containsEntry("saving", totals.savingText())
                .containsEntry("deliveryFee", text(totals.fee())).containsEntry("total", totals.totalText());
        assertThat(summary.get("originalTotal")).isEqualTo(text(api.database().single(
                "SELECT original_total FROM orders WHERE id = ?::uuid", BigDecimal.class, orderId)));
        assertThat(object(detail.get("payment")).get("payable")).isEqualTo(totals.totalText());
    }

    /** The same oracle on a customer or guest view. */
    void assertCustomerRevised(Map<String, Object> view, String orderId, Map<Integer, Integer> current)
            throws SQLException {
        var totals = expected(orderId, current);
        var accepted = accepted(orderId);
        var lines = items(view, "lines");
        assertThat(lines).hasSameSizeAs(accepted);
        for (int i = 0; i < accepted.size(); i++) {
            var line = accepted.get(i);
            int quantity = current.getOrDefault(line.line(), line.quantity());
            assertThat(lines.get(i)).containsEntry("quantity", quantity)
                    .containsEntry("originalQuantity", line.quantity())
                    .containsEntry("unitPrice", text(line.unitPrice()))
                    .containsEntry("lineTotal", text(line.unitPrice().multiply(BigDecimal.valueOf(quantity))));
        }
        var summary = object(view.get("summary"));
        assertThat(summary).containsEntry("items", totals.itemsText()).containsEntry("saving", totals.savingText())
                .containsEntry("deliveryFee", text(totals.fee())).containsEntry("total", totals.totalText());
        assertThat(summary.get("originalTotal")).isEqualTo(text(api.database().single(
                "SELECT original_total FROM orders WHERE id = ?::uuid", BigDecimal.class, orderId)));
    }

    static BigDecimal money(Object text) { return new BigDecimal((String) text); }

    static String text(BigDecimal amount) { return amount.setScale(2, java.math.RoundingMode.UNNECESSARY).toPlainString(); }

    // ---- SQL by Order id ----

    /** {@code orders.revision_number}. */
    int revisionNumber(String orderId) throws SQLException {
        return api.database().single("SELECT revision_number FROM orders WHERE id = ?::uuid", Integer.class, orderId);
    }

    /** One stored revision: the record and its per-line rows. */
    record RevisionRow(int number, long orderVersion, BigDecimal items, BigDecimal saving, BigDecimal fee,
                       BigDecimal total, String note, String actor, Instant at, String requestId,
                       List<String> lines) {}

    /** {@code revisionRows(orderId)}: every revision record, oldest first, with its line rows as {@code n:prev>qty=total}. */
    List<RevisionRow> revisionRows(String orderId) throws SQLException {
        var rows = api.database().query("SELECT r.revision_number, r.order_version, r.items_total, r.saving_total, "
                + "r.delivery_fee, r.total, r.note, u.username, r.occurred_at, r.request_id "
                + "FROM order_revisions r LEFT JOIN users u ON u.id = r.actor_user_id WHERE r.order_id = ?::uuid "
                + "ORDER BY r.revision_number", row -> new Object[]{row.getInt(1), row.getLong(2),
                        row.getBigDecimal(3), row.getBigDecimal(4), row.getBigDecimal(5), row.getBigDecimal(6),
                        row.getString(7), row.getString(8), row.getObject(9, OffsetDateTime.class).toInstant(),
                        row.getString(10)}, orderId);
        var result = new ArrayList<RevisionRow>();
        for (var row : rows) {
            int number = (Integer) row[0];
            var lines = api.database().query("SELECT line_number || ':' || previous_quantity || '>' || quantity "
                    + "|| '=' || line_total FROM order_revision_lines WHERE order_id = ?::uuid AND revision_number = ? "
                    + "ORDER BY line_number", resultRow -> resultRow.getString(1), orderId, number);
            result.add(new RevisionRow(number, (Long) row[1], (BigDecimal) row[2], (BigDecimal) row[3],
                    (BigDecimal) row[4], (BigDecimal) row[5], (String) row[6], (String) row[7], (Instant) row[8],
                    (String) row[9], lines));
        }
        return result;
    }

    /** The revision records and line rows of the Order as text: equal values mean no revision was written. */
    List<String> revisionText(String orderId) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("order_revisions", "order_revision_lines")) {
            rows.addAll(api.database().query("SELECT r::text FROM " + table + " r WHERE order_id = ?::uuid "
                    + "ORDER BY r::text", row -> table + "|" + row.getString(1), orderId));
        }
        return rows;
    }

    /** The current payable by SQL (the latest revision's total, else {@code original_total}). */
    BigDecimal payable(String orderId) throws SQLException {
        return api.database().single("SELECT COALESCE(rev.total, o.original_total) FROM orders o "
                + "LEFT JOIN order_revisions rev ON rev.order_id = o.id AND rev.revision_number = o.revision_number "
                + "WHERE o.id = ?::uuid", BigDecimal.class, orderId);
    }

    /** The {@code ORDER_REVISED} outbox rows of the Order. */
    long revisionEvents(String orderId) throws SQLException { return outcomes.events(orderId, "ORDER_REVISED"); }

    /**
     * Everything a revision (or any command before it) may write for this Order, as text: Ticket 37, 40, 41 and 38's
     * rows plus the lines and both revision tables. Equal values mean nothing was written.
     */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<>(outcomes.written(orderId));
        rows.addAll(dispatch.lineRows(orderId));
        rows.addAll(revisionText(orderId));
        return rows;
    }

    /** The Order's {@code contents_revision} and the review state its staff detail shows. */
    int contentsRevision(String orderId) throws SQLException { return review.contentsRevision(orderId); }

    /** {@code guest_credential_version} (the guest password and access never change with a revision). */
    int guestCredentialVersion(String orderId) throws SQLException {
        return api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid", Integer.class,
                orderId);
    }

    // ---- Order-row blocker on its own JDBC connection ----

    /** A connection holding the Order row {@code FOR UPDATE}; commit or roll back, then close. */
    Connection holdOrder(String orderId) throws SQLException { return cancellation.holdOrder(orderId); }

    /** The backend pid of a holder connection, for {@code ConcurrentDiscountIT.awaitBlocked}. */
    static int pid(Connection connection) throws SQLException { return CancellationTestApi.pid(connection); }
}
