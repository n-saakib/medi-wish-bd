package bd.mediwish.catalog;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.TRACKING;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 shared IT helper (e2e plan section 5): DeliveryPeople and other actors with known passwords (so they can
 * sign in again after a role change), the {@code ready}, {@code assignment} and {@code pickup} commands and the two
 * reads as an actor, the {@code readyOrder} builder (place, confirm, optionally approve, ready; its end state asserted),
 * the exact delivery projection (implementation plan D14) and SQL readers for {@code order_assignments} and the
 * dispatched snapshot. Everything goes through the real HTTP API and real PostgreSQL; no production type is used.
 */
final class DispatchTestApi {
    static final String DELIVERY_PEOPLE = "/api/staff/delivery-people";
    static final String DELIVERY_ORDERS = "/api/delivery/orders";
    static final String READY = "READY_FOR_DELIVERY";
    static final String OUT = "OUT_FOR_DELIVERY";
    /**
     * D14: the exact delivery item keys, in contract order; Ticket 41 D13 appends {@code previousAttempt} and Ticket 43
     * D11 {@code cancellationRequested} (true only while the Order is Out with a Cancellation Request).
     */
    static final List<String> ITEM_KEYS = List.of("id", "trackingNumber", "version", "status", "pickupAllowed",
            "recipientName", "mobile", "addressLine", "city", "lines", "cashToCollect", "previousAttempt",
            "cancellationRequested");
    static final List<String> LINE_KEYS = List.of("name", "saleUnit", "quantity");
    /** Keys a delivery answer never carries at any depth: customer profile, prices, review, history, other assignee. */
    static final Set<String> FORBIDDEN_KEYS = Set.of("customerId", "customerUserId", "userId", "username", "email",
            "addresses", "savedAddresses", "unitPrice", "lineTotal", "sellingPrice", "mrp", "genericName", "summary",
            "payment", "review", "reviews", "reason", "decision", "history", "actor", "deliveryPerson", "assignments",
            "guestAccess", "requiresReview", "cancellationRequest", "notes");

    /** The kind of Order {@link #readyOrder} builds: plain, flagged with review pending, flagged and approved. */
    enum Kind { PLAIN, FLAGGED, APPROVED }

    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;
    private final AccountCartApi carts;

    DispatchTestApi(ManualReviewTestApi review) {
        this.review = review;
        this.checkout = review.checkout();
        this.api = checkout.api();
        this.carts = new AccountCartApi(api);
    }

    ManualReviewTestApi review() { return review; }

    // ---- People ----

    /** A registered User with a known password and one signed-in session. */
    record Person(AccountCartApi.Account account, CatalogTestApi.Actor session) {
        UUID id() { return account.userId(); }
        String username() { return account.username(); }
    }

    /** A fresh User of {@code role}, signed in once. */
    Person person(String role) throws Exception {
        var account = carts.register(role);
        return new Person(account, carts.signIn(account));
    }

    Person deliveryPerson() throws Exception { return person("DELIVERY_PERSON"); }

    /** A new session for the person (after a role change revoked the old one). */
    CatalogTestApi.Actor signIn(Person person) throws Exception { return carts.signIn(person.account()); }

    /** The Admin changes the User's role through the real role route (which revokes the User's sessions). */
    void changeRole(CatalogTestApi.Actor admin, UUID userId, String role) throws Exception {
        assertThat(roleChange(admin, userId, role).statusCode()).as("role change to %s", role).isEqualTo(200);
    }

    /** The raw role-change answer, reading the current {@code rolesVersion} first. */
    HttpResponse<String> roleChange(CatalogTestApi.Actor admin, UUID userId, String role) throws Exception {
        var user = json(api.send("GET", "/api/admin/users/" + userId, admin, null));
        return api.send("PUT", "/api/admin/users/" + userId + "/roles", admin,
                Map.of("role", role, "rolesVersion", user.get("rolesVersion")));
    }

    /** Test-only: the account state set by SQL ({@code CLOSURE_REQUESTED} has no route in release 1 tests). */
    void accountState(UUID userId, String state) throws SQLException {
        assertThat(api.database().update("UPDATE users SET account_state = ? WHERE id = ?", state, userId)).isOne();
    }

    // ---- Commands ----

    /** The ready / assignment body: exactly {@code version} and {@code deliveryPersonId}, in contract order. */
    static Map<String, Object> readyBody(long version, Object deliveryPersonId) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("deliveryPersonId", deliveryPersonId == null ? null : deliveryPersonId.toString());
        return body;
    }

    /** The pickup body: exactly {@code version}. */
    static Map<String, Object> pickupBody(long version) { return Map.of("version", version); }

    HttpResponse<String> ready(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/ready", actor, body);
    }

    HttpResponse<String> ready(CatalogTestApi.Actor actor, Object orderId, long version, UUID deliveryPerson)
            throws Exception {
        return ready(actor, orderId, readyBody(version, deliveryPerson));
    }

    HttpResponse<String> assignment(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", STAFF_ORDERS + "/" + orderId + "/assignment", actor, body);
    }

    HttpResponse<String> assignment(CatalogTestApi.Actor actor, Object orderId, long version, UUID deliveryPerson)
            throws Exception {
        return assignment(actor, orderId, readyBody(version, deliveryPerson));
    }

    HttpResponse<String> pickup(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", DELIVERY_ORDERS + "/" + orderId + "/pickup", actor, body);
    }

    HttpResponse<String> pickup(CatalogTestApi.Actor actor, Object orderId, long version) throws Exception {
        return pickup(actor, orderId, pickupBody(version));
    }

    // ---- Builders ----

    /** A ready Order: the placed Order and its version after {@code ready}. */
    record Ready(ManualReviewTestApi.Placed order, long version) {
        String id() { return order.id(); }
        String tracking() { return order.tracking(); }
    }

    /** Places an Order of {@code kind} (a guest Order when {@code customer} is null), approves it if asked, confirms. */
    ManualReviewTestApi.Placed confirmed(Kind kind, CatalogTestApi.Actor customer, CatalogTestApi.Actor staff)
            throws Exception {
        var order = kind == Kind.PLAIN ? review.plain(customer) : review.flagged(customer);
        if (kind == Kind.APPROVED) {
            assertThat(review.approve(staff, order.id(), review.version(order.id())).statusCode()).as("approve")
                    .isEqualTo(200);
        }
        assertThat(checkout.staffConfirm(staff, order.id(), Map.of("version", review.version(order.id())))
                .statusCode()).as("confirm").isEqualTo(200);
        return order;
    }

    /** {@code readyOrder(kind, assignee)}: place, confirm, (approve), ready; asserts the end state (positive control). */
    Ready readyOrder(Kind kind, CatalogTestApi.Actor customer, CatalogTestApi.Actor staff, Person assignee)
            throws Exception {
        return markReady(confirmed(kind, customer, staff), staff, assignee);
    }

    /** {@code ready} at the current version; asserts {@code READY_FOR_DELIVERY} with the assignee eligible. */
    Ready markReady(ManualReviewTestApi.Placed order, CatalogTestApi.Actor staff, Person assignee) throws Exception {
        long version = review.version(order.id());
        var shown = StaffOrderIT.detail(ready(staff, order.id(), version, assignee.id()));
        assertThat(shown).containsEntry("status", READY).containsEntry("version", (int) version + 1);
        assertThat(object(shown.get("deliveryPerson"))).containsEntry("username", assignee.username())
                .containsEntry("eligible", true);
        return new Ready(order, version + 1);
    }

    /** The assignee picks the Order up at its current version; asserts the {@code 200} delivery item. */
    Map<String, Object> pickedUp(Person assignee, String orderId) throws Exception {
        var item = deliveryItem(pickup(assignee.session(), orderId, review.version(orderId)));
        assertThat(item).containsEntry("status", OUT).containsEntry("pickupAllowed", false);
        return item;
    }

    // ---- Reads ----

    HttpResponse<String> deliveryPeopleResponse(CatalogTestApi.Actor actor) throws Exception {
        return api.send("GET", DELIVERY_PEOPLE, actor, null);
    }

    /** The {@code 200} delivery-people list (D17): exactly {@code items} and {@code totalItems}; items {id, username}. */
    Map<String, Object> deliveryPeople(CatalogTestApi.Actor actor) throws Exception {
        var response = deliveryPeopleResponse(actor);
        assertThat(response.statusCode()).as("delivery-people status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        var body = json(response);
        assertThat(body.keySet()).containsExactly("items", "totalItems");
        for (var item : items(body, "items")) {
            assertThat(item.keySet()).containsExactly("id", "username");
            assertThat((String) item.get("id")).isEqualTo(UUID.fromString((String) item.get("id")).toString());
        }
        assertThat(items(body, "items")).hasSizeLessThanOrEqualTo(200);
        return body;
    }

    /** The usernames the picker offers. */
    List<String> pickerUsernames(CatalogTestApi.Actor actor) throws Exception {
        return items(deliveryPeople(actor), "items").stream().map(item -> (String) item.get("username")).toList();
    }

    /** The raw delivery list answer; {@code query} is appended as given (empty for none). */
    HttpResponse<String> deliveryOrders(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", DELIVERY_ORDERS + query, actor, null);
    }

    /** A {@code 200} delivery page: exactly {@code items, page, size, totalItems}; every item passes D14. */
    static Map<String, Object> deliveryPage(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("delivery list status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("items", "page", "size", "totalItems");
        assertThat(body.get("size")).isEqualTo(20);
        for (var item : items(body, "items")) expectDeliveryItem(item);
        return body;
    }

    /** A {@code 200} pickup answer: one delivery item. */
    static Map<String, Object> deliveryItem(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("pickup status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return expectDeliveryItem(json(response));
    }

    /** D14: the exact item key set and types; no forbidden key at any depth. */
    static Map<String, Object> expectDeliveryItem(Map<String, Object> item) {
        assertThat(item.keySet()).containsExactlyElementsOf(ITEM_KEYS);
        assertThat((String) item.get("id")).isEqualTo(UUID.fromString((String) item.get("id")).toString());
        assertThat((String) item.get("trackingNumber")).matches(TRACKING);
        assertThat(item.get("version")).isInstanceOf(Number.class);
        assertThat(item.get("status")).isIn(READY, OUT);
        assertThat(item.get("pickupAllowed")).isInstanceOf(Boolean.class);
        if (OUT.equals(item.get("status"))) assertThat(item.get("pickupAllowed")).isEqualTo(false);
        assertThat((String) item.get("cashToCollect")).matches("[0-9]+\\.[0-9]{2}");
        assertThat(item.get("cancellationRequested")).isInstanceOf(Boolean.class);
        if (READY.equals(item.get("status"))) assertThat(item.get("cancellationRequested")).isEqualTo(false);
        assertThat(items(item, "lines")).isNotEmpty().allSatisfy(line -> {
            assertThat(line.keySet()).containsExactlyElementsOf(LINE_KEYS);
            assertThat(line.get("quantity")).isInstanceOf(Integer.class);
        });
        assertThat(keys(item)).as("forbidden delivery keys").doesNotContainAnyElementsOf(FORBIDDEN_KEYS);
        return item;
    }

    /** Every item of the caller's list for {@code status}, paging until the end. */
    List<Map<String, Object>> deliveryItems(CatalogTestApi.Actor actor, String status) throws Exception {
        var all = new ArrayList<Map<String, Object>>();
        for (int page = 0; ; page++) {
            var body = deliveryPage(deliveryOrders(actor, "?status=" + status + "&page=" + page));
            all.addAll(items(body, "items"));
            if ((page + 1) * 20 >= ((Number) body.get("totalItems")).intValue()) return all;
        }
    }

    /** The caller's item for the Order in the {@code status} list, or null when it is not listed. */
    Map<String, Object> item(CatalogTestApi.Actor actor, String status, String orderId) throws Exception {
        return deliveryItems(actor, status).stream().filter(item -> orderId.equals(item.get("id"))).findFirst()
                .orElse(null);
    }

    /** The ids the caller sees in the {@code status} list, in list order. */
    List<String> listed(CatalogTestApi.Actor actor, String status) throws Exception {
        return deliveryItems(actor, status).stream().map(item -> (String) item.get("id")).toList();
    }

    /** Every key at every level of a JSON value. */
    static Set<String> keys(Object value) {
        var found = new HashSet<String>();
        if (value instanceof Map<?, ?> map) {
            map.forEach((key, nested) -> {
                found.add((String) key);
                found.addAll(keys(nested));
            });
        } else if (value instanceof List<?> list) list.forEach(nested -> found.addAll(keys(nested)));
        return found;
    }

    // ---- SQL by Order id ----

    /** One {@code order_assignments} row, as {@code statusEvents}/{@code reviewRows} expose theirs. */
    record AssignmentRow(String deliveryPerson, String actor, Instant at, boolean hasRequestId, long orderVersion) {}

    /** The Order's assignment rows, oldest first. */
    List<AssignmentRow> assignmentRows(String orderId) throws SQLException {
        return api.database().query("SELECT d.username, u.username, a.occurred_at, a.request_id IS NOT NULL, "
                + "a.order_version FROM order_assignments a LEFT JOIN users d ON d.id = a.delivery_person_user_id "
                + "LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.order_id = ?::uuid ORDER BY a.order_version",
                row -> new AssignmentRow(row.getString(1), row.getString(2),
                        row.getObject(3, OffsetDateTime.class).toInstant(), row.getBoolean(4), row.getLong(5)),
                orderId);
    }

    /** {@code orders.dispatched_contents_revision}, or null before pickup. */
    Integer dispatchedRevision(String orderId) throws SQLException {
        return api.database().single("SELECT dispatched_contents_revision FROM orders WHERE id = ?::uuid",
                Integer.class, orderId);
    }

    /** {@code orders.dispatched_at}, or null before pickup. */
    Instant dispatchedAt(String orderId) throws SQLException {
        var at = api.database().single("SELECT dispatched_at FROM orders WHERE id = ?::uuid", OffsetDateTime.class,
                orderId);
        return at == null ? null : at.toInstant();
    }

    /** The current assignee's username, or null. */
    String assignee(String orderId) throws SQLException {
        return api.database().single("SELECT u.username FROM orders o LEFT JOIN users u "
                + "ON u.id = o.delivery_person_user_id WHERE o.id = ?::uuid", String.class, orderId);
    }

    /** The actor username and time of the Order's one status change to {@code toStatus}. */
    record StatusRow(String actor, Instant at, boolean hasRequestId, long orderVersion) {}

    StatusRow statusRow(String orderId, String toStatus) throws SQLException {
        var rows = api.database().query("SELECT u.username, c.occurred_at, c.request_id IS NOT NULL, c.order_version "
                + "FROM order_status_changes c LEFT JOIN users u ON u.id = c.actor_user_id "
                + "WHERE c.order_id = ?::uuid AND c.to_status = ?",
                row -> new StatusRow(row.getString(1), row.getObject(2, OffsetDateTime.class).toInstant(),
                        row.getBoolean(3), row.getLong(4)), orderId, toStatus);
        assertThat(rows).as("status changes to %s", toStatus).hasSize(1);
        return rows.getFirst();
    }

    /** The Order's {@code ORDER_OUT_FOR_DELIVERY} outbox rows. */
    long outForDeliveryEvents(String orderId) throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = 'ORDER_OUT_FOR_DELIVERY'", Long.class, orderId);
    }

    /** The Order's lines as text (the dispatched contents). */
    List<String> lineRows(String orderId) throws SQLException {
        return api.database().query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY line_number",
                row -> row.getString(1), orderId);
    }

    /** Everything a Ticket 37 or 40 command may write for this Order, as text: equal values mean nothing was written. */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<>(review.written(orderId));
        rows.addAll(api.database().query("SELECT r::text FROM order_assignments r WHERE order_id = ?::uuid "
                + "ORDER BY r::text", row -> "order_assignments|" + row.getString(1), orderId));
        return rows;
    }
}
