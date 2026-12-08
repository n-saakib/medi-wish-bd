package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_PAYMENT_ATTEMPTS;
import static bd.mediwish.catalog.CheckoutApi.GUEST_PAYMENT_ATTEMPTS;
import static bd.mediwish.catalog.CheckoutApi.attemptBody;
import static bd.mediwish.catalog.CheckoutApi.csrfHeaders;
import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 27 IT helper (E2E plan sections 4 and 5). {@link #start(ControlledSslCommerz)} is the only way a
 * {@code PaymentStart*IT} starts its application: the real {@code SslCommerzGateway} is pointed at the stub (base URL and
 * the one allowed page origin), with the stub's synthetic store values and the fixed synthetic callback origin, and a
 * {@link #restart()} keeps those overrides. It places Orders with a payment method, initiates them, reads attempt rows
 * by SQL (the merchant reference never leaves the server), filters stub calls by the test's own Orders, starts second
 * processes on the same schema (optionally through a {@link DisconnectableTcpProxy}) and applies the R1 stale-value
 * fixtures. The stub is owned by the IT class, which closes it after this helper.
 */
final class PaymentTestApi implements AutoCloseable {
    static final Duration PROVIDER_TIMEOUT = Duration.ofSeconds(2);
    static final String RETURN_URL = TestDatabase.PAYMENT_CALLBACK_BASE_URL + "/api/payments/sslcommerz/return";
    static final List<String> OPEN_KEYS = List.of("state", "amount", "currency", "gatewayUrl");
    static final List<String> VERIFYING_KEYS = List.of("state", "amount", "currency");

    private final ControlledSslCommerz stub;
    private final DiscountTestApi api;
    private final CheckoutApi checkout;

    private PaymentTestApi(ControlledSslCommerz stub, DiscountTestApi api) throws Exception {
        this.stub = stub;
        this.api = api;
        this.checkout = new CheckoutApi(api);
    }

    static PaymentTestApi start(ControlledSslCommerz stub) throws Exception { return start(stub, Map.of(), 3); }

    /** As {@link #start(ControlledSslCommerz)} with more overrides and a JDBC socket timeout for lock-heavy classes. */
    static PaymentTestApi start(ControlledSslCommerz stub, Map<String, Object> overrides, int socketTimeoutSeconds)
            throws Exception {
        var properties = new HashMap<>(stubProperties(stub));
        properties.putAll(overrides);
        var api = DiscountTestApi.start(properties, socketTimeoutSeconds);
        try {
            return new PaymentTestApi(stub, api);
        } catch (Exception failure) {
            api.close();
            throw failure;
        }
    }

    /** The overrides that point an application at {@code stub}; without the origin every SESSION would be UNKNOWN. */
    static Map<String, Object> stubProperties(ControlledSslCommerz stub) {
        return Map.of(
                "app.payments.sslcommerz.base-url", stub.origin(),
                "app.payments.sslcommerz.gateway-page-origins", stub.origin(),
                "app.payments.sslcommerz.store-id", stub.storeId(),
                "app.payments.sslcommerz.store-password", stub.storePassword(),
                "app.payments.callback-base-url", TestDatabase.PAYMENT_CALLBACK_BASE_URL,
                "app.payments.provider-timeout", PROVIDER_TIMEOUT.toString());
    }

    ControlledSslCommerz stub() { return stub; }
    DiscountTestApi api() { return api; }
    CheckoutApi checkout() { return checkout; }
    TestDatabase database() { return api.database(); }
    TestApplication application() { return api.application(); }

    /** Restarts the application under test with the same stub overrides; the schema is kept. */
    void restart() { api.restart(DiscountTestApi.TODAY); }

    // ---- Orders ----

    /**
     * A placed Order: the Tracking Number, the shown total, the one-time guest password (null for an account), the
     * placement body, and the guest session or the Customer.
     */
    record Order(String tracking, String total, String password, Map<String, Object> body, CheckoutApi.Guest guest,
                 CatalogTestApi.Actor customer) {
        boolean isGuest() { return guest != null; }
    }

    Order guestOrder(String method, List<Map<String, Object>> lines) throws Exception {
        return guestOrder(checkout.guest(), method, lines);
    }

    Order guestOrder(CheckoutApi.Guest guest, String method, List<Map<String, Object>> lines) throws Exception {
        var body = checkout.body(UUID.randomUUID(), lines, method);
        var answer = placed(checkout.placeGuest(guest, body), 201, true, method, "PLACED");
        return order(answer, body, guest, null);
    }

    /** Fills the account cart with {@code lines} and places them with a manual address. */
    Order accountOrder(CatalogTestApi.Actor customer, String method, List<Map<String, Object>> lines) throws Exception {
        checkout.fillCart(customer, lines);
        return accountOrder(customer, checkout.body(UUID.randomUUID(), lines, method));
    }

    /** Places {@code body} for {@code customer} (the caller filled the cart). */
    Order accountOrder(CatalogTestApi.Actor customer, Map<String, Object> body) throws Exception {
        var answer = placed(checkout.placeAccount(customer, body), 201, false, (String) body.get("paymentMethod"),
                "PLACED");
        return order(answer, body, null, customer);
    }

    private static Order order(Map<String, Object> answer, Map<String, Object> body, CheckoutApi.Guest guest,
                               CatalogTestApi.Actor customer) {
        String total = (String) object(object(answer.get("order")).get("summary")).get("total");
        return new Order(trackingNumber(answer), total, (String) answer.get("guestPassword"), body, guest, customer);
    }

    /** Resends the Order's placement body on its own route and scope. */
    HttpResponse<String> replay(Order order) throws Exception {
        return order.isGuest() ? checkout.placeGuest(order.guest(), order.body())
                : checkout.placeAccount(order.customer(), order.body());
    }

    /** An initiation body for the Order at its shown total under {@code attemptKey}. */
    static Map<String, Object> attempt(Order order, UUID attemptKey) {
        return attemptBody(order.tracking(), attemptKey, order.total());
    }

    /** Initiates on the Order's own route and scope with {@code body}. */
    HttpResponse<String> initiate(Order order, Object body) throws Exception {
        return order.isGuest() ? checkout.initiateGuest(order.guest(), body)
                : checkout.initiateAccount(order.customer(), body);
    }

    /** Initiates on another application (a second process or a fresh one) on the Order's own route and scope. */
    static HttpResponse<String> initiate(TestApplication application, Order order, Object body) throws Exception {
        if (order.isGuest()) {
            var headers = csrfHeaders(order.guest().csrf(), order.guest().binding());
            headers.put("Content-Type", "application/json");
            return application.send("POST", GUEST_PAYMENT_ATTEMPTS, headers, encode(body));
        }
        return application.send("POST", ACCOUNT_PAYMENT_ATTEMPTS, Map.of("Authorization",
                "Bearer " + order.customer().token(), "Content-Type", "application/json"), encode(body));
    }

    // ---- Answers ----

    /** A {@code 201}/{@code 200} {@code OPEN} answer (A6): exact key sets, the amount, {@code BDT}; returns the attempt. */
    Map<String, Object> opened(HttpResponse<String> response, int status, String amount) {
        var attempt = attemptAnswer(response, status, amount, "OPEN", OPEN_KEYS);
        assertThat(((String) attempt.get("gatewayUrl")).startsWith(stub.origin() + ControlledSslCommerz.GATEWAY_PATH))
                .as("gateway URL on the stub origin").isTrue();
        return attempt;
    }

    /** A {@code 201}/{@code 200} {@code VERIFYING} answer (A6, A7): no {@code gatewayUrl}. */
    static Map<String, Object> verifying(HttpResponse<String> response, int status, String amount) {
        return attemptAnswer(response, status, amount, "VERIFYING", VERIFYING_KEYS);
    }

    static Map<String, Object> attemptAnswer(HttpResponse<String> response, int status, String amount, String state,
                                             List<String> keys) {
        assertThat(response.statusCode()).as("initiation status").isEqualTo(status);
        assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(type ->
                assertThat(type).startsWith("application/json"));
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrder("attempt", "replayed");
        assertThat(body.get("replayed")).isEqualTo(status == 200);
        var attempt = object(body.get("attempt"));
        assertThat(attempt.keySet()).containsExactlyInAnyOrderElementsOf(keys);
        assertThat(attempt).containsEntry("state", state).containsEntry("amount", amount).containsEntry("currency", "BDT");
        return attempt;
    }

    // ---- Attempt rows and stub calls ----

    /** One {@code payment_attempts} row of an Order, oldest first. */
    record Attempt(String merchantReference, String state, String amount, String currency, boolean hasGatewayUrl) {}

    List<Attempt> attempts(String trackingNumber) throws SQLException {
        return database().query("SELECT a.merchant_reference, a.state, a.amount::text, a.currency, "
                + "a.gateway_url IS NOT NULL FROM payment_attempts a JOIN orders o ON o.id = a.order_id "
                + "WHERE o.tracking_number = ? ORDER BY a.created_at, a.merchant_reference",
                row -> new Attempt(row.getString(1), row.getString(2), row.getString(3), row.getString(4),
                        row.getBoolean(5)), trackingNumber);
    }

    /** The stored gateway URL of the Order's attempt with {@code merchantReference} (null when none). */
    String gatewayUrl(String merchantReference) throws SQLException {
        return database().query("SELECT gateway_url FROM payment_attempts WHERE merchant_reference = ?",
                row -> row.getString(1), merchantReference).getFirst();
    }

    /**
     * Stub calls for this Order only: its merchant references, or its stored recipient name (synthetic and unique per
     * Order) as {@code cus_name}, so a call whose row was never written still counts.
     */
    List<ControlledSslCommerz.Call> calls(Order order) throws SQLException { return calls(order.tracking()); }

    List<ControlledSslCommerz.Call> calls(String trackingNumber) throws SQLException {
        String recipient = database().single("SELECT recipient_name FROM orders WHERE tracking_number = ?", String.class,
                trackingNumber);
        return stub.calls(attempts(trackingNumber).stream().map(Attempt::merchantReference).toList(), recipient);
    }

    /** The Order's {@code orders} and {@code order_lines} rows as text (initiation never changes them). */
    List<String> orderRows(Order order) throws Exception { return checkout.orderRows(order.tracking()); }

    // ---- Processes ----

    /** Another process on this schema with the same stub overrides plus {@code overrides} (the two-app pattern). */
    TestApplication secondProcess(Map<String, Object> overrides) {
        return process(database().applicationProperties(), overrides);
    }

    /** A process on this schema whose JDBC connections go through {@code proxy}, with the stub overrides. */
    TestApplication secondProcess(DisconnectableTcpProxy proxy, Map<String, Object> overrides) {
        return process(database().applicationProperties(proxy.port()), overrides);
    }

    private TestApplication process(Map<String, Object> base, Map<String, Object> overrides) {
        var properties = new HashMap<>(CatalogTestApi.applicationProperties(base, 3));
        properties.putAll(stubProperties(stub));
        properties.putAll(overrides);
        var application = TestApplication.start(properties, MovableDiscountCalendar.class);
        try {
            application.bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
            return application;
        } catch (RuntimeException failure) {
            application.close();
            throw failure;
        }
    }

    /** A proxy in front of the test database, for a process whose record commit a test can lose. */
    DisconnectableTcpProxy withProxy() throws IOException {
        return new DisconnectableTcpProxy(database().host(), database().port());
    }

    // ---- R1 stale-value fixtures (E2E plan section 4) ----

    /**
     * Stand-in for Ticket 39: in one transaction lowers the first line of quantity 2 or more of this Order by one unit
     * and lowers {@code line_total}, {@code items_total}, {@code saving_total} and {@code original_total} to match, so
     * every CHECK holds. Touches only this Order. Returns the new total.
     */
    String reduceOrder(String trackingNumber) throws SQLException {
        try (var connection = database().connect()) {
            connection.setAutoCommit(false);
            try {
                UUID order;
                int lineNumber;
                BigDecimal unitPrice;
                BigDecimal unitSaving;
                try (var select = connection.prepareStatement("SELECT l.order_id, l.line_number, l.unit_price, "
                        + "l.unit_saving FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE o.tracking_number = ? "
                        + "AND l.quantity >= 2 ORDER BY l.line_number LIMIT 1 FOR UPDATE")) {
                    select.setString(1, trackingNumber);
                    try (var row = select.executeQuery()) {
                        if (!row.next()) throw new IllegalStateException("reduceOrder needs a line of quantity 2 or more");
                        order = row.getObject(1, UUID.class);
                        lineNumber = row.getInt(2);
                        unitPrice = row.getBigDecimal(3);
                        unitSaving = row.getBigDecimal(4);
                    }
                }
                try (var line = connection.prepareStatement("UPDATE order_lines SET quantity = quantity - 1, "
                        + "line_total = line_total - unit_price WHERE order_id = ? AND line_number = ?")) {
                    line.setObject(1, order);
                    line.setInt(2, lineNumber);
                    assertThat(line.executeUpdate()).isOne();
                }
                String total;
                try (var totals = connection.prepareStatement("UPDATE orders SET items_total = items_total - ?, "
                        + "saving_total = saving_total - ?, original_total = original_total - ? WHERE id = ? "
                        + "RETURNING original_total::text")) {
                    totals.setBigDecimal(1, unitPrice);
                    totals.setBigDecimal(2, unitSaving);
                    totals.setBigDecimal(3, unitPrice);
                    totals.setObject(4, order);
                    try (var row = totals.executeQuery()) {
                        assertThat(row.next()).isTrue();
                        total = row.getString(1);
                    }
                }
                connection.commit();
                return total;
            } catch (SQLException | RuntimeException failure) {
                connection.rollback();
                throw failure;
            }
        }
    }

    /**
     * Stand-in for Ticket 38 (backend only): widens {@code ck_orders_status} in this run schema to admit
     * {@code CANCELLED} (once) and sets this Order {@code CANCELLED}.
     */
    void cancelOrder(String trackingNumber) throws SQLException {
        String definition = database().single("SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c "
                + "JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = ? AND c.conname = 'ck_orders_status'",
                String.class, database().schema());
        if (!definition.contains("CANCELLED")) {
            database().update("ALTER TABLE orders DROP CONSTRAINT ck_orders_status");
            database().update("ALTER TABLE orders ADD CONSTRAINT ck_orders_status "
                    + "CHECK (status IN ('PLACED', 'CONFIRMED', 'CANCELLED'))");
        }
        assertThat(database().update("UPDATE orders SET status = 'CANCELLED' WHERE tracking_number = ?", trackingNumber))
                .isOne();
    }

    /** The {@code orders.id} of a Tracking Number, for the Ticket 34 staff routes. */
    UUID orderId(String trackingNumber) throws SQLException {
        return database().single("SELECT id FROM orders WHERE tracking_number = ?", UUID.class, trackingNumber);
    }

    /** A copy of {@code body} with {@code key} set to {@code value} (or removed when {@code value} is the marker). */
    static Map<String, Object> with(Map<String, Object> body, String key, Object value) {
        var changed = new LinkedHashMap<>(body);
        if (value == REMOVE) changed.remove(key);
        else changed.put(key, value);
        return changed;
    }

    static final Object REMOVE = new Object();

    @Override
    public void close() throws Exception { api.close(); }
}
