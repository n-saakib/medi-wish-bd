package bd.mediwish.catalog;

import bd.mediwish.notification.DeliveryPolicy;
import bd.mediwish.notification.NotificationProperties;
import bd.mediwish.notification.NotificationWorker;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 26 IT helper: places Orders through the real checkout routes, reads the staff notification status, drives
 * {@link NotificationWorker#runOnce(Instant)} with explicit instants, reads deliveries and capture files, starts second
 * processes on the same schema and installs commit-time failures. It holds no worker or provider reference, so every
 * call reaches the current application context after a restart.
 */
final class NotificationTestApi {
    static final String STATUS = "/api/staff/orders/notification-status";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private static final String VERIFIER = "$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic";

    private final DiscountTestApi api;
    private final CheckoutApi checkout;
    private final List<Map<String, Object>> lines;
    private final String expectedTotal;

    NotificationTestApi(CheckoutApi checkout) throws Exception {
        this.checkout = checkout;
        this.api = checkout.api();
        // One line at 12.00 plus the 17.25 Delivery Fee: a total with cents, below any grouping separator.
        this.lines = List.of(line(checkout.product("12.00"), 1));
        this.expectedTotal = checkout.expectedTotal(lines);
    }

    // ---- Time and the worker ----

    /** A base instant PostgreSQL stores exactly; instants derived by whole seconds or more round-trip too. */
    static Instant t0() { return Instant.now().truncatedTo(ChronoUnit.MICROS); }

    NotificationProperties properties() { return api.application().bean(NotificationProperties.class); }

    /** The backoff after attempt {@code n}: retry-base x BACKOFF_FACTOR^(n-1), capped at MAX_BACKOFF. */
    Duration backoff(int attempt) {
        Duration step = properties().retryBase();
        for (int i = 1; i < attempt; i++) step = step.multipliedBy(DeliveryPolicy.BACKOFF_FACTOR);
        return step.compareTo(DeliveryPolicy.MAX_BACKOFF) > 0 ? DeliveryPolicy.MAX_BACKOFF : step;
    }

    /** One second after a claim made at {@code claimedAt} has expired. */
    Instant afterLease(Instant claimedAt) { return claimedAt.plus(properties().lease()).plusSeconds(1); }

    void runOnce(Instant now) { runOnce(api.application(), now); }

    static void runOnce(TestApplication application, Instant now) {
        application.bean(NotificationWorker.class).runOnce(now);
    }

    /**
     * Runs a pass at each due time of the Order's {@code channel} delivery from {@code start} until it is terminal.
     * Each due time equals the attempt time plus that attempt's backoff, and a pass one second earlier makes no call.
     * Returns the stored delivery after each attempt, the terminal one last.
     */
    List<Delivery> driveToTerminal(String tracking, String channel, Instant start) throws Exception {
        var afterEachAttempt = new ArrayList<Delivery>();
        Instant at = start;
        for (int attempt = 1; ; attempt++) {
            runOnce(at);
            var delivery = delivery(tracking, channel);
            afterEachAttempt.add(delivery);
            assertThat(delivery.attempts()).as("attempts").isEqualTo(attempt);
            if (!delivery.state().equals("PENDING")) return afterEachAttempt;
            assertThat(attempt).as("bounded by max-attempts").isLessThan(properties().maxAttempts());
            assertThat(delivery.nextAttemptAt()).isEqualTo(at.plus(backoff(attempt)));
            int calls = ControlledNotificationProviders.calls(delivery.dedupeKey()).size();
            runOnce(delivery.nextAttemptAt().minusSeconds(1));
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as("no early resend").hasSize(calls);
            at = delivery.nextAttemptAt();
        }
    }

    /**
     * Section 4 isolation: with accepting providers, runs passes far ahead until no event is unfanned and no delivery
     * is PENDING or SENDING, so a later case in the same schema never meets this case's rows.
     */
    void drain() throws Exception {
        ControlledNotificationProviders.reset();
        Instant at = t0().plus(Duration.ofDays(1));
        for (int pass = 0; pass < 100 && openWork() > 0; pass++) {
            runOnce(at);
            at = at.plus(Duration.ofHours(2));                 // beyond the lease and the largest backoff
        }
        assertThat(openWork()).as("open notification work after drain").isZero();
        ControlledNotificationProviders.reset();
    }

    private long openWork() throws SQLException {
        return api.database().single("SELECT (SELECT count(*) FROM notification_deliveries "
                + "WHERE state IN ('PENDING', 'SENDING')) + (SELECT count(*) FROM outbox_events e "
                + "WHERE e.event_type IN ('ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY', "
                + "'ORDER_DELIVERED', 'ORDER_DELIVERY_FAILED', 'ORDER_RETURNED') "
                + "AND NOT EXISTS (SELECT 1 FROM notification_deliveries d "
                + "WHERE d.outbox_event_id = e.id))", Long.class);
    }

    // ---- Orders and Customers ----

    /** A placed Order: what the {@code 201} showed, what was sent, and its {@code orders}/lines rows at placement. */
    record Placed(String tracking, String total, String password, String mobile, Map<String, Object> body,
                  CheckoutApi.Guest guest, CatalogTestApi.Actor customer, List<String> rows) {}

    Placed guestOrder() throws Exception { return guestOrder(checkout.guest(), CheckoutApi.address()); }

    Placed guestOrder(CheckoutApi.Guest guest, Map<String, Object> address) throws Exception {
        var body = CheckoutApi.body(UUID.randomUUID(), lines, address, expectedTotal);
        return placed(CheckoutApi.placed(checkout.placeGuest(guest, body), 201, true), body, guest, null);
    }

    /** {@code count} guest Orders from one browser session. */
    List<Placed> guestOrders(int count) throws Exception {
        var guest = checkout.guest();
        var orders = new ArrayList<Placed>();
        for (int i = 0; i < count; i++) orders.add(guestOrder(guest, CheckoutApi.address()));
        return orders;
    }

    Placed accountOrder(CatalogTestApi.Actor customer) throws Exception {
        checkout.fillCart(customer, lines);
        var body = CheckoutApi.body(UUID.randomUUID(), lines, CheckoutApi.address(), expectedTotal);
        return placed(CheckoutApi.placed(checkout.placeAccount(customer, body), 201, false), body, null, customer);
    }

    private Placed placed(Map<String, Object> answer, Map<String, Object> body, CheckoutApi.Guest guest,
                          CatalogTestApi.Actor customer) throws Exception {
        String tracking = CheckoutApi.trackingNumber(answer);
        String total = (String) object(object(answer.get("order")).get("summary")).get("total");
        String mobile = (String) object(body.get("address")).get("mobile");
        return new Placed(tracking, total, (String) answer.get("guestPassword"), mobile, body, guest, customer,
                checkout.orderRows(tracking));
    }

    HttpResponse<String> replay(Placed order) throws Exception {
        return order.guest() == null ? checkout.placeAccount(order.customer(), order.body())
                : checkout.placeGuest(order.guest(), order.body());
    }

    /**
     * The Order is untouched by notification work: same rows and {@code PLACED}, one delivery per channel, an empty
     * account cart, and a replay is {@code 200} with the same Tracking Number that adds no outbox or delivery row.
     */
    void assertOrderKept(Placed order) throws Exception {
        assertThat(checkout.orderRows(order.tracking())).isEqualTo(order.rows());
        assertThat(api.database().single("SELECT status FROM orders WHERE tracking_number = ?", String.class,
                order.tracking())).isEqualTo("PLACED");
        assertThat(api.database().single("SELECT count(*) - count(DISTINCT d.channel) FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, order.tracking())).as("one delivery per channel").isZero();
        if (order.customer() != null) {
            assertThat(api.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                    order.customer().userId())).as("the account cart stays empty").isZero();
        }
        var before = rowCounts(order.tracking());
        var replay = CheckoutApi.placed(replay(order), 200, false);
        assertThat(CheckoutApi.trackingNumber(replay)).isEqualTo(order.tracking());
        assertThat(rowCounts(order.tracking())).isEqualTo(before);
    }

    record RowCounts(long outbox, long deliveries) {}

    /** Outbox and delivery rows of one Order. */
    RowCounts rowCounts(String tracking) throws SQLException {
        return api.database().query("SELECT (SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?), (SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?)",
                row -> new RowCounts(row.getLong(1), row.getLong(2)), tracking, tracking).getFirst();
    }

    /** A signed-in Customer with a known password, with or without a profile email (unverified when present). */
    record Customer(CatalogTestApi.Actor actor, String password, String mobile, String email) {}

    Customer customer(boolean withEmail) throws Exception {
        String suffix = PublicCatalogIT.token();
        String username = "notify_" + suffix;
        String password = "Synthetic-" + suffix + "-1";
        String mobile = mobile("018");
        String email = withEmail ? "notify." + suffix + "@example.test" : null;
        var registration = new LinkedHashMap<String, Object>();
        registration.put("username", username);
        registration.put("mobile", mobile);
        if (email != null) registration.put("email", email);
        registration.put("password", password);
        assertThat(api.send("POST", "/api/auth/register", (CatalogTestApi.Actor) null, registration).statusCode())
                .isEqualTo(201);
        var login = DiscountTestApi.successful(api.send("POST", "/api/auth/login", (CatalogTestApi.Actor) null,
                Map.of("identifier", username, "password", password)), 200);
        UUID id = api.database().single("SELECT id FROM users WHERE username = ?", UUID.class, username);
        return new Customer(new CatalogTestApi.Actor(id, username, (String) login.get("accessToken"), "CUSTOMER"),
                password, mobile, email);
    }

    /** Changes the profile email (null removes it) and mobile through the Ticket 11 route, confirming the password. */
    void changeContacts(Customer customer, String email, String mobile) throws Exception {
        var profile = DiscountTestApi.successful(api.send("GET", "/api/user/me/profile", customer.actor(), null), 200);
        var body = new LinkedHashMap<String, Object>();
        body.put("fullName", profile.get("fullName"));
        body.put("email", email);
        body.put("mobile", mobile);
        body.put("dateOfBirth", profile.get("dateOfBirth"));
        body.put("version", profile.get("version"));
        body.put("currentPassword", customer.password());
        var changed = DiscountTestApi.successful(api.send("PUT", "/api/user/me/profile", customer.actor(), body), 200);
        assertThat(changed).containsEntry("email", email).containsEntry("mobile", mobile);
    }

    static String mobile(String prefix) {
        return prefix + String.format("%08d", ThreadLocalRandom.current().nextInt(100_000_000));
    }

    /** A well-formed Tracking Number from the full alphabet (almost surely unknown). */
    static String trackingNumber() {
        var symbols = new StringBuilder("MW-");
        for (int i = 0; i < 8; i++) {
            if (i == 4) symbols.append('-');
            symbols.append(SYMBOLS.charAt(ThreadLocalRandom.current().nextInt(SYMBOLS.length())));
        }
        return symbols.toString();
    }

    // ---- The status route ----

    HttpResponse<String> statusResponse(CatalogTestApi.Actor actor, Object body) throws Exception {
        return api.send("POST", STATUS, actor, body);
    }

    /** A {@code 200} status read with the exact 3.1 key sets and no Tracking Number echo. */
    Map<String, Object> status(CatalogTestApi.Actor actor, String tracking) throws Exception {
        return statusBody(statusResponse(actor, Map.of("trackingNumber", tracking)), tracking);
    }

    /** The status read for an application started without {@code CatalogTestApi} (IT-26-07 upgrade). */
    static HttpResponse<String> statusResponse(TestApplication application, String token, String tracking)
            throws Exception {
        return application.send("POST", STATUS, Map.of("Authorization", "Bearer " + token,
                "Content-Type", "application/json"), encode(Map.of("trackingNumber", tracking)));
    }

    static Map<String, Object> statusBody(HttpResponse<String> response, String tracking) {
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).as("no Tracking Number echo").doesNotContain(tracking.toUpperCase(Locale.ROOT));
        var body = json(response);
        assertThat(body).containsOnlyKeys("events");
        for (var event : items(body, "events")) {
            assertThat(event).containsOnlyKeys("type", "state", "createdAt", "deliveries");
            assertThat(instant(event.get("createdAt"))).isNotNull();
            for (var delivery : items(event, "deliveries")) {
                assertThat(delivery).containsOnlyKeys("channel", "state", "attempts", "outcome", "nextAttemptAt",
                        "updatedAt");
            }
        }
        return body;
    }

    /** The only event of a status body, an {@code ORDER_PLACED}. */
    static Map<String, Object> event(Map<String, Object> status) {
        var events = items(status, "events");
        assertThat(events).hasSize(1);
        assertThat(events.getFirst()).containsEntry("type", "ORDER_PLACED");
        return events.getFirst();
    }

    /** Ticket 34: the one event of {@code type} in a status body that may hold several. */
    static Map<String, Object> event(Map<String, Object> status, String type) {
        var events = items(status, "events").stream().filter(event -> type.equals(event.get("type"))).toList();
        assertThat(events).as("%s events", type).hasSize(1);
        return events.getFirst();
    }

    static List<String> channels(Map<String, Object> status) {
        return items(event(status), "deliveries").stream().map(delivery -> (String) delivery.get("channel")).toList();
    }

    static Map<String, Object> delivery(Map<String, Object> status, String channel) {
        return items(event(status), "deliveries").stream().filter(delivery -> channel.equals(delivery.get("channel")))
                .findFirst().orElseThrow();
    }

    static Instant instant(Object value) { return value == null ? null : Instant.parse((String) value); }

    // ---- Stored deliveries ----

    record Delivery(String channel, String dedupeKey, String state, int attempts, String outcome,
                    Instant nextAttemptAt, Instant claimedUntil) {}

    List<Delivery> deliveries(String tracking) throws SQLException { return deliveries(api.database(), tracking); }

    /** The {@code ORDER_PLACED} deliveries of the Order by SQL, {@code SMS} first. */
    static List<Delivery> deliveries(TestDatabase database, String tracking) throws SQLException {
        return deliveries(database, tracking, "ORDER_PLACED");
    }

    /** Ticket 34: the Order's deliveries of one event type by SQL, {@code SMS} first. */
    static List<Delivery> deliveries(TestDatabase database, String tracking, String eventType) throws SQLException {
        return database.query("SELECT d.channel, d.dedupe_key, d.state, d.attempts, d.outcome, d.next_attempt_at, "
                + "d.claimed_until FROM notification_deliveries d JOIN outbox_events e ON e.id = d.outbox_event_id "
                + "JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ? AND e.event_type = ? "
                + "ORDER BY d.channel DESC",
                row -> new Delivery(row.getString(1), row.getString(2), row.getString(3), row.getInt(4),
                        row.getString(5), stored(row.getObject(6, OffsetDateTime.class)),
                        stored(row.getObject(7, OffsetDateTime.class))), tracking, eventType);
    }

    /** The one {@code ORDER_PLACED} delivery of the Order on {@code channel}. */
    Delivery delivery(String tracking, String channel) throws SQLException {
        return delivery(tracking, "ORDER_PLACED", channel);
    }

    /** Ticket 34: the one delivery of the Order's {@code eventType} event on {@code channel}. */
    Delivery delivery(String tracking, String eventType, String channel) throws SQLException {
        var matching = deliveries(api.database(), tracking, eventType).stream()
                .filter(delivery -> delivery.channel().equals(channel)).toList();
        assertThat(matching).as("%s %s delivery", eventType, channel).hasSize(1);
        return matching.getFirst();
    }

    /**
     * Ticket 41: the deliveries of each {@code eventType} event of the Order, one list per outbox row, oldest event
     * first and {@code SMS} first within it; for the types a retry or a second failure repeats.
     */
    List<List<Delivery>> eventDeliveries(String tracking, String eventType) throws SQLException {
        var events = api.database().query("SELECT e.id::text FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND e.event_type = ? ORDER BY e.created_at, e.id",
                row -> row.getString(1), tracking, eventType);
        var grouped = new ArrayList<List<Delivery>>();
        for (String event : events) {
            grouped.add(api.database().query("SELECT d.channel, d.dedupe_key, d.state, d.attempts, d.outcome, "
                    + "d.next_attempt_at, d.claimed_until FROM notification_deliveries d "
                    + "WHERE d.outbox_event_id = ?::uuid ORDER BY d.channel DESC",
                    row -> new Delivery(row.getString(1), row.getString(2), row.getString(3), row.getInt(4),
                            row.getString(5), stored(row.getObject(6, OffsetDateTime.class)),
                            stored(row.getObject(7, OffsetDateTime.class))), event));
        }
        return grouped;
    }

    /** The whole stored row as text, to prove a late result changed nothing. */
    String deliveryRow(String dedupeKey) throws SQLException {
        return api.database().single("SELECT d::text FROM notification_deliveries d WHERE dedupe_key = ?", String.class,
                dedupeKey);
    }

    private static Instant stored(OffsetDateTime value) { return value == null ? null : value.toInstant(); }

    // ---- Capture files ----

    /**
     * Parsed capture files ({@code <CHANNEL>-<dedupeKey>-<uuid>.json}) for one dedupe key; files of other deliveries
     * in the shared directory are ignored, and a leftover {@code .json.tmp} for this key fails the name check.
     */
    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> captured(Path directory, String channel, String dedupeKey) throws IOException {
        var parsed = new ArrayList<Map<String, Object>>();
        try (var files = Files.list(directory)) {
            for (Path file : files.filter(path -> path.getFileName().toString().contains(dedupeKey)).toList()) {
                assertThat(file.getFileName().toString())
                        .matches(channel + "-" + dedupeKey + "-" + TestApplication.UUID_PATTERN + "\\.json");
                parsed.add(JSON.readValue(Files.readString(file, StandardCharsets.UTF_8), Map.class));
            }
        }
        return parsed;
    }

    // ---- Processes and injected failures ----

    /** Another process on the same schema (the two-app pattern), worker off, with the controlled providers. */
    TestApplication secondProcess(Map<String, Object> overrides) {
        return process(api.database().applicationProperties(), overrides, ControlledNotificationProviders.class);
    }

    /** A process on this schema from {@code base} (for example a proxy port's properties) plus overrides. */
    TestApplication process(Map<String, Object> base, Map<String, Object> overrides, Class<?>... extraSources) {
        var properties = new HashMap<>(CatalogTestApi.applicationProperties(base, 3));
        properties.putAll(overrides);
        Class<?>[] sources = new Class<?>[extraSources.length + 1];
        sources[0] = MovableDiscountCalendar.class;
        System.arraycopy(extraSources, 0, sources, 1, extraSources.length);
        var application = TestApplication.start(properties, sources);
        try {
            application.bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
            return application;
        } catch (RuntimeException failure) {
            application.close();
            throw failure;
        }
    }

    /** Until closed, a checkout for recipient {@code marker} writes its Order and outbox row and fails at COMMIT. */
    AutoCloseable withRollbackTrigger(String marker) throws SQLException {
        if (!marker.matches("[A-Za-z ]{1,40}")) throw new IllegalArgumentException("Unsafe marker");
        return withCommitFailure("orders", "NEW.recipient_name = '" + marker + "'", "INSERT");
    }

    /** Until closed, every transaction inserting into {@code table} rolls back at COMMIT, as a crash before commit. */
    AutoCloseable withFailingTrigger(String table) throws SQLException {
        if (!table.matches("[a-z_]{1,63}")) throw new IllegalArgumentException("Unsafe table name");
        return withCommitFailure(table, "true", "INSERT");
    }

    /** Until closed, every transaction updating a row of {@code table} rolls back at COMMIT, as a crash before commit. */
    AutoCloseable withFailingUpdateTrigger(String table) throws SQLException {
        if (!table.matches("[a-z_]{1,63}")) throw new IllegalArgumentException("Unsafe table name");
        return withCommitFailure(table, "true", "UPDATE");
    }

    private AutoCloseable withCommitFailure(String table, String condition, String event) throws SQLException {
        var database = api.database();
        database.update("CREATE FUNCTION mw_fail_at_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF "
                + condition + " THEN RAISE EXCEPTION 'synthetic commit failure'; END IF; RETURN NEW; END $$");
        try {
            database.update("CREATE CONSTRAINT TRIGGER mw_fail_at_commit AFTER " + event + " ON " + table
                    + " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION mw_fail_at_commit()");
        } catch (SQLException failure) {
            database.update("DROP FUNCTION mw_fail_at_commit()");
            throw failure;
        }
        return () -> {
            database.update("DROP TRIGGER mw_fail_at_commit ON " + table);
            database.update("DROP FUNCTION mw_fail_at_commit()");
        };
    }

    // ---- Privacy scans (ported from frontend checkoutSupport.ts) ----

    /** The guest password as shown, canonical (upper case, no dashes) and both lower-case forms. */
    static List<String> secretForms(String password) {
        String canonical = password.toUpperCase(Locale.ROOT).replace("-", "");
        return List.copyOf(new LinkedHashSet<>(List.of(password, canonical, password.toLowerCase(Locale.ROOT),
                canonical.toLowerCase(Locale.ROOT))));
    }

    /** Base tables of the run schema with any row whose text contains one of {@code values}, case-insensitively. */
    List<String> tablesContaining(List<String> values) throws SQLException {
        if (values.isEmpty()) throw new IllegalArgumentException("tablesContaining needs values");
        for (String value : values) {
            if (!value.matches("[A-Za-z0-9_.~+/=-]{4,200}")) throw new IllegalArgumentException("Token-like values only");
        }
        var database = api.database();
        var found = new ArrayList<String>();
        for (String table : database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1), database.schema())) {
            if (!table.matches("[a-z_][a-z0-9_]*")) throw new IllegalStateException("Unexpected table name");
            for (String value : values) {
                String pattern = "%" + value.replaceAll("[\\\\%_]", "\\\\$0") + "%";
                if (database.single("SELECT EXISTS (SELECT 1 FROM " + table + " x WHERE x::text ILIKE ?)",
                        Boolean.class, pattern)) {
                    found.add(table);
                    break;
                }
            }
        }
        return found;
    }

    // ---- SQL seeds (IT-26-05c, IT-26-07) ----

    /**
     * Inserts one Order and its {@code ORDER_PLACED} outbox row, both created at {@code createdAt}, on the given
     * connection (inside its transaction, if any). A null {@code customer} makes a guest Order. Returns the Tracking
     * Number.
     */
    static String seedOrder(Connection connection, UUID customer, Instant createdAt) throws SQLException {
        String tracking = trackingNumber();
        UUID order = UUID.randomUUID();
        var at = OffsetDateTime.ofInstant(createdAt, ZoneOffset.UTC);
        try (var insert = connection.prepareStatement("INSERT INTO orders(id, tracking_number, status, payment_method, "
                + "customer_user_id, guest_binding_hash, guest_password_verifier, placement_id, request_fingerprint, "
                + "recipient_name, mobile, address_line, city, items_total, saving_total, delivery_fee, original_total, "
                + "priced_on, placed_at) VALUES (?, ?, 'PLACED', 'COD', ?::uuid, ?, ?, ?, ?, 'Seeded Recipient', ?, "
                + "'House 1', 'City', 100.00, 0.00, 17.25, 117.25, DATE '2020-01-15', ?)")) {
            insert.setObject(1, order);
            insert.setString(2, tracking);
            insert.setString(3, customer == null ? null : customer.toString());
            insert.setString(4, customer == null ? HexFormat.of().formatHex(randomBytes()) : null);
            insert.setString(5, customer == null ? VERIFIER : null);
            insert.setObject(6, UUID.randomUUID());
            insert.setString(7, "f".repeat(64));
            insert.setString(8, mobile("017"));
            insert.setObject(9, at);
            insert.executeUpdate();
        }
        try (var outbox = connection.prepareStatement(
                "INSERT INTO outbox_events(id, event_type, order_id, created_at) VALUES (?, 'ORDER_PLACED', ?, ?)")) {
            outbox.setObject(1, UUID.randomUUID());
            outbox.setObject(2, order);
            outbox.setObject(3, at);
            outbox.executeUpdate();
        }
        return tracking;
    }

    /** A Customer row with a profile email, inserted by SQL (no password sign-in). */
    static UUID seedCustomer(TestDatabase database, String email) throws SQLException {
        UUID id = UUID.randomUUID();
        database.update("WITH u AS (INSERT INTO users(id, username, mobile, email, password_hash, created_at) "
                + "VALUES (?, ?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u", id, "seeded_" + id.toString()
                .replace("-", "").substring(0, 12), mobile("017"), email);
        return id;
    }

    private static byte[] randomBytes() {
        byte[] bytes = new byte[32];
        ThreadLocalRandom.current().nextBytes(bytes);
        return bytes;
    }

    /** Registers a synthetic User through the API, gives them {@code role} and signs in; returns the access token. */
    static String signIn(TestApplication application, TestDatabase database, String role) throws Exception {
        String suffix = PublicCatalogIT.token();
        String username = "notify_" + suffix;
        String password = "Synthetic-" + suffix + "-1";
        var headers = Map.of("Content-Type", "application/json");
        assertThat(application.send("POST", "/api/auth/register", headers, encode(Map.of("username", username,
                "mobile", mobile("017"), "password", password))).statusCode()).isEqualTo(201);
        assertThat(database.update("UPDATE user_roles SET role = ? WHERE user_id = (SELECT id FROM users "
                + "WHERE username = ?)", role, username)).isOne();
        var login = application.send("POST", "/api/auth/login", headers,
                encode(Map.of("identifier", username, "password", password)));
        assertThat(login.statusCode()).isEqualTo(200);
        return (String) json(login).get("accessToken");
    }
}
