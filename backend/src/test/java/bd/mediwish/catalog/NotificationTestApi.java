package bd.mediwish.catalog;

import bd.mediwish.notification.DeliveryPolicy;
import bd.mediwish.notification.NotificationEventTypes;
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
        return driveToTerminal(driver(), tracking, channel, start);
    }

    /**
     * Ticket 52: as {@link #driveToTerminal(String, String, Instant)} for the Order's {@code eventType} event. Scripts
     * are per channel and shared, so every provider call on {@code channel} observed during the drive must carry the
     * target delivery's dedupe key; a call for any other delivery on that channel fails the drive (drain earlier
     * deliveries to {@code SENT} first). Calls on the other channel use their own script and are ignored.
     */
    List<Delivery> driveToTerminal(String tracking, String eventType, String channel, Instant start)
            throws Exception {
        return driveToTerminal(driver(), tracking, eventType, channel, start);
    }

    /**
     * Ticket 52 (amended 2026-12-10 after Ticket 41): as {@link #driveToTerminal(String, String, String, Instant)} for
     * the {@code occurrence}-th {@code eventType} event of the Order (1 = earliest by {@code created_at}, then id).
     */
    List<Delivery> driveToTerminal(String tracking, String eventType, int occurrence, String channel, Instant start)
            throws Exception {
        return driveToTerminal(driver(), tracking, eventType, occurrence, channel, start);
    }

    /** What a drive needs from the running application; a seam so the loop is unit-tested without one. */
    interface Driver {
        void runOnce(Instant at) throws Exception;

        /** How many {@code eventType} events the Order holds. */
        int events(String tracking, String eventType) throws Exception;

        Delivery delivery(String tracking, String eventType, int occurrence, String channel) throws Exception;

        List<ControlledNotificationProviders.Call> calls();

        int maxAttempts();

        Duration backoff(int attempt);
    }

    private Driver driver() {
        return new Driver() {
            @Override public void runOnce(Instant at) { NotificationTestApi.this.runOnce(at); }

            @Override public int events(String tracking, String eventType) throws SQLException {
                return eventCount(tracking, eventType);
            }

            @Override public Delivery delivery(String tracking, String eventType, int occurrence, String channel)
                    throws SQLException {
                return NotificationTestApi.this.delivery(tracking, eventType, occurrence, channel);
            }

            @Override public List<ControlledNotificationProviders.Call> calls() {
                return ControlledNotificationProviders.calls();
            }

            @Override public int maxAttempts() { return properties().maxAttempts(); }

            @Override public Duration backoff(int attempt) { return NotificationTestApi.this.backoff(attempt); }
        };
    }

    /** The {@code ORDER_PLACED} drive: the pre-Ticket 52 signature delegates here. */
    static List<Delivery> driveToTerminal(Driver driver, String tracking, String channel, Instant start)
            throws Exception {
        return driveToTerminal(driver, tracking, "ORDER_PLACED", channel, start);
    }

    /** The event's only occurrence; refuses a type the Order holds more than once (use the occurrence overload). */
    static List<Delivery> driveToTerminal(Driver driver, String tracking, String eventType, String channel,
                                          Instant start) throws Exception {
        singleEvent(driver.events(tracking, eventType), eventType);
        return driveToTerminal(driver, tracking, eventType, 1, channel, start);
    }

    static List<Delivery> driveToTerminal(Driver driver, String tracking, String eventType, int occurrence,
                                          String channel, Instant start) throws Exception {
        var afterEachAttempt = new ArrayList<Delivery>();
        int observed = driver.calls().size();
        Instant at = start;
        for (int attempt = 1; ; attempt++) {
            driver.runOnce(at);
            var delivery = driver.delivery(tracking, eventType, occurrence, channel);
            observed = assertOnlyTarget(driver.calls(), observed, channel, delivery.dedupeKey());
            afterEachAttempt.add(delivery);
            assertThat(delivery.attempts()).as("attempts").isEqualTo(attempt);
            if (!delivery.state().equals("PENDING")) return afterEachAttempt;
            assertThat(attempt).as("bounded by max-attempts").isLessThan(driver.maxAttempts());
            assertThat(delivery.nextAttemptAt()).isEqualTo(at.plus(driver.backoff(attempt)));
            int calls = targetCalls(driver.calls(), delivery.dedupeKey());
            driver.runOnce(delivery.nextAttemptAt().minusSeconds(1));
            assertThat(targetCalls(driver.calls(), delivery.dedupeKey())).as("no early resend").isEqualTo(calls);
            observed = assertOnlyTarget(driver.calls(), observed, channel, delivery.dedupeKey());
            at = delivery.nextAttemptAt();
        }
    }

    /** Every {@code channel} call after index {@code from} is for {@code dedupeKey}; returns the new end index. */
    static int assertOnlyTarget(List<ControlledNotificationProviders.Call> calls, int from, String channel,
                                String dedupeKey) {
        for (var call : calls.subList(Math.min(from, calls.size()), calls.size())) {
            if (call.channel().equals(channel) && !call.dedupeKey().equals(dedupeKey)) {
                throw new AssertionError("A provider call for another delivery was observed during the drive; "
                        + "drain earlier deliveries before scripting this channel");
            }
        }
        return calls.size();
    }

    private static int targetCalls(List<ControlledNotificationProviders.Call> calls, String dedupeKey) {
        return (int) calls.stream().filter(call -> call.dedupeKey().equals(dedupeKey)).count();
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
                + "WHERE e.event_type IN (" + NotificationEventTypes.sqlList() + ") "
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

    /**
     * Ticket 34: the one delivery of the Order's {@code eventType} event on {@code channel}; refuses a type the Order
     * holds more than once (Ticket 52 amendment: use the occurrence form).
     */
    Delivery delivery(String tracking, String eventType, String channel) throws SQLException {
        singleEvent(eventCount(tracking, eventType), eventType);
        var matching = deliveries(api.database(), tracking, eventType).stream()
                .filter(delivery -> delivery.channel().equals(channel)).toList();
        assertThat(matching).as("%s %s delivery", eventType, channel).hasSize(1);
        return matching.getFirst();
    }

    /** Ticket 52: the {@code channel} delivery of the Order's {@code occurrence}-th {@code eventType} event. */
    Delivery delivery(String tracking, String eventType, int occurrence, String channel) throws SQLException {
        var events = eventDeliveries(tracking, eventType);
        assertThat(events).as("%s events", eventType).hasSizeGreaterThanOrEqualTo(occurrence);
        var matching = events.get(occurrence - 1).stream().filter(delivery -> delivery.channel().equals(channel))
                .toList();
        assertThat(matching).as("%s#%d %s delivery", eventType, occurrence, channel).hasSize(1);
        return matching.getFirst();
    }

    /** Ticket 52: how many {@code eventType} events the Order holds. */
    int eventCount(String tracking, String eventType) throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND e.event_type = ?", Long.class, tracking, eventType).intValue();
    }

    /** The forms without an occurrence name a type the Order holds at most once. */
    static void singleEvent(int events, String eventType) {
        if (events > 1) {
            throw new IllegalArgumentException(eventType + " repeats in this Order; name the occurrence");
        }
    }

    /**
     * Ticket 52 (D12, advancing clock): every outbox event of the Order has a later {@code created_at} than the one
     * before it, so occurrence numbers follow the command order.
     */
    void assertEventTimesAdvance(String tracking) throws SQLException {
        var times = api.database().query("SELECT e.created_at FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? ORDER BY e.created_at, e.id",
                row -> row.getObject(1, OffsetDateTime.class).toInstant(), tracking);
        for (int i = 1; i < times.size(); i++) {
            assertThat(times.get(i)).as("event %d created after event %d", i + 1, i).isAfter(times.get(i - 1));
        }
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
        return withFailingTrigger(table, "INSERT");
    }

    /** Until closed, every transaction updating a row of {@code table} rolls back at COMMIT, as a crash before commit. */
    AutoCloseable withFailingUpdateTrigger(String table) throws SQLException {
        return withFailingTrigger(table, "UPDATE");
    }

    /**
     * Ticket 47: as {@link #withFailingUpdateTrigger(String)} for the one row whose {@code id} is {@code rowId}
     * (for example a {@code users} row), so a pass over several rows fails on that row only. A deferred constraint
     * trigger: it fires at COMMIT, after every statement of the transaction ran. Only an {@code id} column is matched,
     * and the id is a {@link UUID}, so nothing user-controlled reaches the SQL text.
     */
    AutoCloseable withFailingUpdateTrigger(String table, UUID rowId) throws SQLException {
        return withCommitFailure(checkedTable(table), "NEW.id = '" + rowId + "'", "UPDATE");
    }

    /**
     * Ticket 52: as {@link #withFailingTrigger(String)} for {@code events}, one of {@code INSERT}, {@code UPDATE} or
     * {@code INSERT OR UPDATE}: every transaction that inserts or updates a row of {@code table} as named fails at
     * COMMIT (a deferred constraint trigger), so a read that writes nothing is unaffected.
     */
    AutoCloseable withFailingTrigger(String table, String events) throws SQLException {
        return withCommitFailure(checkedTable(table), "true", checkedEvents(events));
    }

    private static final List<String> TRIGGER_EVENTS = List.of("INSERT", "UPDATE", "INSERT OR UPDATE");

    static String checkedTable(String table) {
        if (table == null || !table.matches("[a-z_]{1,63}")) throw new IllegalArgumentException("Unsafe table name");
        return table;
    }

    static String checkedEvents(String events) {
        if (events == null || !TRIGGER_EVENTS.contains(events)) throw new IllegalArgumentException("Unsupported trigger events");
        return events;
    }

    private AutoCloseable withCommitFailure(String table, String condition) throws SQLException {
        return withCommitFailure(table, condition, "INSERT");
    }

    private AutoCloseable withCommitFailure(String table, String condition, String events) throws SQLException {
        var database = api.database();
        database.update("CREATE FUNCTION mw_fail_at_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF "
                + condition + " THEN RAISE EXCEPTION 'synthetic commit failure'; END IF; RETURN NEW; END $$");
        try {
            database.update("CREATE CONSTRAINT TRIGGER mw_fail_at_commit AFTER " + events + " ON " + table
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

    // ---- Ticket 52: customer messages, the failed list and the follow-up ----

    static final List<String> MESSAGE_ITEM_KEYS = List.of("event", "channel", "occurrence", "status", "reason",
            "attempts", "updatedAt", "followedUp");
    /** D14 (amended 2026-12-10 after Ticket 41): the reachable maximum of one Order's items (Order L). */
    static final int MAX_READ_ITEMS = 397;
    /** Keys and raw codes no Ticket 52 body may carry (the frontend {@code forbiddenMessageKeys} plus raw codes). */
    static final List<String> FORBIDDEN_MESSAGE_TEXT = List.of("nextAttemptAt", "claimedUntil", "\"state\"",
            "\"outcome\"", "dedupeKey", "recipient", "subject", "\"text\"", "payload", "provider", "deliveryId",
            "eventId", "PROVIDER_UNAVAILABLE", "PROVIDER_UNKNOWN", "INTERRUPTED", "LOCAL_FAILURE", "NO_RECIPIENT",
            "\"REJECTED\"", "SENDING", "\"UNKNOWN\"", "password", "Exception");

    static String messagesPath(Object orderId) { return CheckoutApi.STAFF_ORDERS + "/" + orderId + "/customer-messages"; }

    static String followUpPath(Object orderId) { return messagesPath(orderId) + "/follow-up"; }

    /** The raw per-Order read, sent as given. */
    HttpResponse<String> messagesResponse(CatalogTestApi.Actor actor, Object orderId) throws Exception {
        return api.send("GET", messagesPath(orderId), actor, null);
    }

    /** A {@code 200} per-Order read with the exact contract key sets. */
    Map<String, Object> staffMessages(CatalogTestApi.Actor actor, Object orderId) throws Exception {
        return messagesBody(messagesResponse(actor, orderId));
    }

    /**
     * Exactly {@code {items, totalItems}}; each item exactly the eight keys with an integer {@code occurrence} of at
     * least 1 and a unique {@code (event, channel, occurrence)}; {@code followedUp} null or {by, at}.
     */
    static Map<String, Object> messagesBody(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("customer-messages status").isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("items", "totalItems");
        var items = items(body, "items");
        assertThat(items).hasSizeLessThanOrEqualTo(MAX_READ_ITEMS);
        assertThat(body.get("totalItems")).isEqualTo(items.size());
        var triples = new LinkedHashSet<String>();
        for (var item : items) {
            assertThat(item.keySet()).containsExactlyElementsOf(MESSAGE_ITEM_KEYS);
            assertThat(item.get("occurrence")).isInstanceOf(Integer.class);
            assertThat((Integer) item.get("occurrence")).isPositive();
            assertThat(triples.add(item.get("event") + "/" + item.get("channel") + "#" + item.get("occurrence")))
                    .as("unique (event, channel, occurrence)").isTrue();
            assertThat(instant(item.get("updatedAt"))).isNotNull();
            assertThat(item.get("attempts")).isInstanceOf(Integer.class);
            if (item.get("followedUp") != null) {
                var followedUp = object(item.get("followedUp"));
                assertThat(followedUp.keySet()).containsExactly("by", "at");
                assertThat(instant(followedUp.get("at"))).isNotNull();
            }
        }
        for (String forbidden : FORBIDDEN_MESSAGE_TEXT) {
            assertThat(response.body()).as("no %s in the body", forbidden).doesNotContain(forbidden);
        }
        return body;
    }

    /** The one item of {@code event}/{@code channel} (channel null for a queued event); fails when it repeats. */
    static Map<String, Object> message(Map<String, Object> body, String event, String channel) {
        var matching = items(body, "items").stream().filter(item -> event.equals(item.get("event"))
                && java.util.Objects.equals(channel, item.get("channel"))).toList();
        assertThat(matching).as("%s/%s item", event, channel).hasSize(1);
        return matching.getFirst();
    }

    /** Ticket 52: the one item of {@code event}/{@code channel}/{@code occurrence}. */
    static Map<String, Object> message(Map<String, Object> body, String event, String channel, int occurrence) {
        var matching = items(body, "items").stream().filter(item -> event.equals(item.get("event"))
                && java.util.Objects.equals(channel, item.get("channel"))
                && Integer.valueOf(occurrence).equals(item.get("occurrence"))).toList();
        assertThat(matching).as("%s/%s#%d item", event, channel, occurrence).hasSize(1);
        return matching.getFirst();
    }

    /** Ticket 52: the {@code EVENT/CHANNEL#n} triples of a body, in body order. */
    static List<String> tripleNames(Map<String, Object> body) {
        return items(body, "items").stream()
                .map(item -> item.get("event") + "/" + item.get("channel") + "#" + item.get("occurrence")).toList();
    }

    /** Ticket 52: the open ({@code FAILED}/{@code UNCERTAIN}, not followed up) triples of a body, in body order. */
    static List<String> openTriples(Map<String, Object> body) {
        return items(body, "items").stream()
                .filter(item -> List.of("FAILED", "UNCERTAIN").contains(item.get("status"))
                        && item.get("followedUp") == null)
                .map(item -> item.get("event") + "/" + item.get("channel") + "#" + item.get("occurrence")).toList();
    }

    /** The raw staff queue answer for a query string (starting with {@code ?}). */
    HttpResponse<String> affectedResponse(CatalogTestApi.Actor actor, String query) throws Exception {
        return checkout.staffQueue(actor, query);
    }

    /** A {@code 200} failed-list page: the unchanged Ticket 34 QueuePage shape. */
    Map<String, Object> affectedOrders(CatalogTestApi.Actor actor, String query) throws Exception {
        return StaffOrderIT.queue(affectedResponse(actor, query));
    }

    /** One {@code messages=FAILED} page. */
    Map<String, Object> affectedPage(CatalogTestApi.Actor actor, int page) throws Exception {
        return affectedOrders(actor, "?messages=FAILED&page=" + page);
    }

    /** The failed-list item of {@code tracking}, walking every page from 0; empty when it is not listed. */
    java.util.Optional<Map<String, Object>> findAffected(CatalogTestApi.Actor actor, String tracking)
            throws Exception {
        return findAffected(page -> affectedPage(actor, page), tracking);
    }

    boolean listed(CatalogTestApi.Actor actor, String tracking) throws Exception {
        return findAffected(actor, tracking).isPresent();
    }

    @FunctionalInterface
    interface PageReader {
        Map<String, Object> page(int page) throws Exception;
    }

    /** Stops at the page that holds {@code tracking}, at an empty page, or once the pages reach {@code totalItems}. */
    static java.util.Optional<Map<String, Object>> findAffected(PageReader reader, String tracking)
            throws Exception {
        long seen = 0;
        for (int page = 0; page < 10_000; page++) {
            var body = reader.page(page);
            var items = items(body, "items");
            for (var item : items) {
                if (tracking.equals(item.get("trackingNumber"))) return java.util.Optional.of(item);
            }
            seen += items.size();
            if (items.isEmpty() || seen >= ((Number) body.get("totalItems")).longValue()) {
                return java.util.Optional.empty();
            }
        }
        throw new IllegalStateException("The failed list did not end");
    }

    /** The raw follow-up answer; Bearer only, no CSRF token. */
    HttpResponse<String> followUpResponse(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", followUpPath(orderId), actor, body);
    }

    /** A {@code 200} follow-up: the refreshed per-Order body. */
    Map<String, Object> followUp(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return messagesBody(followUpResponse(actor, orderId, body));
    }

    /**
     * A follow-up body from {@code EVENT/CHANNEL#n} triples, in the given order; {@code EVENT/CHANNEL} alone means
     * occurrence 1 (Ticket 52, amended 2026-12-10 after Ticket 41).
     */
    static Map<String, Object> triples(String... triples) {
        return triples(List.of(triples));
    }

    static Map<String, Object> triples(List<String> triples) {
        var messages = new ArrayList<Map<String, Object>>();
        for (String triple : triples) {
            String[] hash = triple.split("#", -1);
            if (hash.length > 2) throw new IllegalArgumentException("A triple is EVENT/CHANNEL#n");
            String[] parts = hash[0].split("/", -1);
            if (parts.length != 2) throw new IllegalArgumentException("A triple is EVENT/CHANNEL#n");
            var message = new LinkedHashMap<String, Object>();
            message.put("event", parts[0]);
            message.put("channel", parts[1]);
            message.put("occurrence", hash.length == 2 ? Integer.parseInt(hash[1]) : 1);
            messages.add(message);
        }
        return Map.of("messages", messages);
    }

    private static final List<String> ORDER_SIDE_TABLES = List.of("order_lines", "order_status_changes",
            "order_reviews", "order_assignments", "outbox_events", "guest_password_regenerations",
            "guest_password_emails");

    /**
     * The Order-side fingerprint (section 4.1): the {@code orders} row (status, {@code version}, totals, payment,
     * dispatch snapshot, guest credential version) and every row of the Order's lines, history, reviews, assignments,
     * outbox events and guest-password ledgers. Equal values mean nothing about the Order changed.
     */
    List<String> orderSide(Object orderId) throws SQLException {
        var database = api.database();
        var rows = new ArrayList<String>(database.query("SELECT r::text FROM orders r WHERE id = ?::uuid",
                row -> row.getString(1), orderId.toString()));
        for (String table : ORDER_SIDE_TABLES) {
            rows.addAll(database.query("SELECT r::text FROM " + table + " r WHERE order_id = ?::uuid "
                    + "ORDER BY r::text", row -> table + "|" + row.getString(1), orderId.toString()));
        }
        return rows;
    }

    /** The Order id of a Tracking Number. */
    UUID orderId(String tracking) throws SQLException {
        return api.database().single("SELECT id FROM orders WHERE tracking_number = ?", UUID.class, tracking);
    }

    /**
     * Every delivery row of the Order as text ({@code event, channel, dedupe key, state, attempts, outcome,
     * next_attempt_at, claimed_until, updated_at}, plus {@code followed_up_at, followed_up_by} when asked), by event
     * time then SMS first.
     */
    List<String> deliveryFingerprint(String tracking, boolean withFollowUp) throws SQLException {
        return api.database().query("SELECT ROW(e.event_type, d.channel, d.dedupe_key, d.state, d.attempts, d.outcome, "
                + "d.next_attempt_at, d.claimed_until, d.updated_at"
                + (withFollowUp ? ", d.followed_up_at, d.followed_up_by" : "") + ")::text "
                + "FROM notification_deliveries d JOIN outbox_events e ON e.id = d.outbox_event_id "
                + "JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ? "
                + "ORDER BY e.created_at, e.id, d.channel DESC", row -> row.getString(1), tracking);
    }

    List<String> deliveryFingerprint(String tracking) throws SQLException { return deliveryFingerprint(tracking, true); }

    /** The stored follow-up of one delivery: {@code followed_up_by} (null if none or deleted) and {@code at}. */
    record FollowUp(UUID by, Instant at) {}

    /** The follow-up of the event's only occurrence; refuses a repeated type. */
    FollowUp storedFollowUp(String tracking, String eventType, String channel) throws SQLException {
        singleEvent(eventCount(tracking, eventType), eventType);
        return storedFollowUp(tracking, eventType, 1, channel);
    }

    /** Ticket 52: the follow-up of the {@code channel} delivery of the {@code occurrence}-th event. */
    FollowUp storedFollowUp(String tracking, String eventType, int occurrence, String channel) throws SQLException {
        var rows = api.database().query("SELECT d.followed_up_by, d.followed_up_at FROM notification_deliveries d "
                + "JOIN (" + RANKED + ") e ON e.id = d.outbox_event_id WHERE e.rank = ? AND d.channel = ?",
                row -> new FollowUp(row.getObject(1, UUID.class), stored(row.getObject(2, OffsetDateTime.class))),
                tracking, eventType, occurrence, channel);
        assertThat(rows).as("%s#%d %s delivery", eventType, occurrence, channel).hasSize(1);
        return rows.getFirst();
    }

    /** The Order's events of one type with their occurrence ({@code rank}); binds tracking and type. */
    private static final String RANKED = "SELECT e.id, row_number() OVER (ORDER BY e.created_at, e.id) AS rank "
            + "FROM outbox_events e JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ? AND e.event_type = ?";

    /** What {@link #seedOutcome} writes; {@code updatedAt} null keeps the row's value. */
    record SeedTarget(String state, String outcome, Integer attempts, Instant nextAttemptAt, Instant updatedAt) {}

    /**
     * The guarded target of a seed (section 4.1/4.2): {@code FAILED} with {@code REJECTED}, {@code LOCAL_FAILURE},
     * {@code PROVIDER_UNAVAILABLE} (attempts = max) or {@code NO_RECIPIENT} (EMAIL of an account Order only);
     * {@code UNKNOWN} with {@code PROVIDER_UNKNOWN} or {@code INTERRUPTED}; retrying {@code PENDING} with
     * {@code PROVIDER_UNAVAILABLE}, attempts 1, due one hour after {@code now}. A terminal service-class outcome
     * defaults {@code updated_at} to {@code now - 2 h}, outside Ticket 53's exhausted window.
     */
    static SeedTarget seedTarget(String state, String outcome, String channel, boolean accountOrder,
                                 int maxAttempts, Instant now, Instant updatedAt) {
        if (!List.of("SMS", "EMAIL").contains(channel)) throw new IllegalArgumentException("Unknown channel");
        Instant serviceDefault = updatedAt != null ? updatedAt : now.minus(Duration.ofHours(2));
        switch (state + "/" + outcome) {
            case "FAILED/REJECTED":
                return new SeedTarget(state, outcome, null, null, updatedAt);
            case "FAILED/NO_RECIPIENT":
                if (!channel.equals("EMAIL") || !accountOrder) {
                    throw new IllegalArgumentException("NO_RECIPIENT only on an account Order's EMAIL delivery");
                }
                return new SeedTarget(state, outcome, null, null, updatedAt);
            case "FAILED/LOCAL_FAILURE", "UNKNOWN/PROVIDER_UNKNOWN", "UNKNOWN/INTERRUPTED":
                return new SeedTarget(state, outcome, null, null, serviceDefault);
            case "FAILED/PROVIDER_UNAVAILABLE":
                return new SeedTarget(state, outcome, maxAttempts, null, serviceDefault);
            case "PENDING/PROVIDER_UNAVAILABLE":
                return new SeedTarget(state, outcome, 1, now.plus(Duration.ofHours(1)), updatedAt);
            default:
                throw new IllegalArgumentException("Unsupported seed target");
        }
    }

    Delivery seedOutcome(String tracking, String eventType, String channel, String state, String outcome)
            throws SQLException {
        return seedOutcome(tracking, eventType, channel, state, outcome, null);
    }

    /** Guarded SQL on the event's only occurrence; refuses a repeated type (name the occurrence). */
    Delivery seedOutcome(String tracking, String eventType, String channel, String state, String outcome,
                         Instant updatedAt) throws SQLException {
        singleEvent(eventCount(tracking, eventType), eventType);
        return seedOutcome(tracking, eventType, 1, channel, state, outcome, updatedAt);
    }

    Delivery seedOutcome(String tracking, String eventType, int occurrence, String channel, String state,
                         String outcome) throws SQLException {
        return seedOutcome(tracking, eventType, occurrence, channel, state, outcome, null);
    }

    /**
     * Ticket 52 (amended 2026-12-10 after Ticket 41): guarded SQL on exactly the {@code SENT} delivery of the
     * {@code occurrence}-th {@code eventType} event on {@code channel}; asserts one row.
     */
    Delivery seedOutcome(String tracking, String eventType, int occurrence, String channel, String state,
                         String outcome, Instant updatedAt) throws SQLException {
        var target = seedTarget(state, outcome, channel, accountOrder(tracking), properties().maxAttempts(), t0(),
                updatedAt);
        int updated = api.database().update("UPDATE notification_deliveries d SET state = ?, outcome = ?, "
                + "attempts = COALESCE(CAST(? AS smallint), d.attempts), next_attempt_at = CAST(? AS timestamptz), "
                + "updated_at = COALESCE(CAST(? AS timestamptz), d.updated_at) FROM (" + RANKED + ") e "
                + "WHERE e.id = d.outbox_event_id AND e.rank = ? AND d.channel = ? AND d.state = 'SENT'",
                target.state(), target.outcome(), target.attempts(), offset(target.nextAttemptAt()),
                offset(target.updatedAt()), tracking, eventType, occurrence, channel);
        assertThat(updated).as("seeded %s#%d/%s from SENT", eventType, occurrence, channel).isOne();
        return delivery(tracking, eventType, occurrence, channel);
    }

    /**
     * Ticket 52 (Order L): every delivery of the Order, all {@code SENT}, to one target in one guarded statement
     * (SMS-valid targets only); asserts that the statement updated every delivery and returns the count.
     */
    int seedAllOutcomes(String tracking, String state, String outcome) throws SQLException {
        var target = seedTarget(state, outcome, "SMS", accountOrder(tracking), properties().maxAttempts(), t0(), null);
        int deliveries = api.database().single("SELECT count(*) FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, tracking).intValue();
        int updated = api.database().update("UPDATE notification_deliveries d SET state = ?, outcome = ?, "
                + "attempts = COALESCE(CAST(? AS smallint), d.attempts), next_attempt_at = CAST(? AS timestamptz), "
                + "updated_at = COALESCE(CAST(? AS timestamptz), d.updated_at) FROM outbox_events e, orders o "
                + "WHERE e.id = d.outbox_event_id AND o.id = e.order_id AND o.tracking_number = ? "
                + "AND d.state = 'SENT'", target.state(), target.outcome(), target.attempts(),
                offset(target.nextAttemptAt()), offset(target.updatedAt()), tracking);
        assertThat(updated).as("every delivery seeded from SENT").isEqualTo(deliveries);
        return updated;
    }

    private boolean accountOrder(String tracking) throws SQLException {
        return api.database().single("SELECT customer_user_id IS NOT NULL FROM orders WHERE tracking_number = ?",
                Boolean.class, tracking);
    }

    /** Sets {@code updated_at} of one delivery (tie rows in IT-52-01j); refuses a repeated type. */
    void setUpdatedAt(String tracking, String eventType, String channel, Instant updatedAt) throws SQLException {
        singleEvent(eventCount(tracking, eventType), eventType);
        setUpdatedAt(tracking, eventType, 1, channel, updatedAt);
    }

    /** Ticket 52: sets {@code updated_at} of the {@code channel} delivery of the {@code occurrence}-th event. */
    void setUpdatedAt(String tracking, String eventType, int occurrence, String channel, Instant updatedAt)
            throws SQLException {
        assertThat(api.database().update("UPDATE notification_deliveries d SET updated_at = ? FROM (" + RANKED
                + ") e WHERE e.id = d.outbox_event_id AND e.rank = ? AND d.channel = ?", offset(updatedAt), tracking,
                eventType, occurrence, channel)).isOne();
    }

    // ---- Ticket 52: the largest reachable Order (Order L, D14) ----

    /** Order L's shape: 98 failed attempts and retries; 200 History entries; 199 events; 397 deliveries. */
    static final int LARGEST_RETRIES = 98;
    static final int LARGEST_HISTORY = 200;
    static final int LARGEST_EVENTS = 199;

    /**
     * Builds Order L through the real Ticket 41 routes ({@link DispatchTestApi} and {@link DeliveryOutcomeTestApi}
     * unedited): an account Order of {@code customer} (with email) made ready by {@code staff}, picked up by
     * {@code assignee}, then 98 x (the assignee's failed attempt + the staff retry back to the assignee), each at the
     * version just read and at a later application-clock instant; asserts 200 History entries and 199 events in
     * advancing time, then runs passes until all 397 deliveries are {@code SENT}.
     */
    DispatchTestApi.Ready largestOrder(CatalogTestApi.Actor staff, DispatchTestApi dispatch,
                                       DeliveryOutcomeTestApi outcomes, CatalogTestApi.Actor customer,
                                       DispatchTestApi.Person assignee) throws Exception {
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, customer, staff, assignee);
        dispatch.pickedUp(assignee, ready.id());
        var review = dispatch.review();
        for (int i = 0; i < LARGEST_RETRIES; i++) {
            assertThat(outcomes.failed(assignee.session(), ready.id(), review.version(ready.id()),
                    "Order L attempt " + (i + 1)).statusCode()).as("failed attempt %d", i + 1).isEqualTo(200);
            assertThat(outcomes.retry(staff, ready.id(), review.version(ready.id()), assignee.id()).statusCode())
                    .as("retry %d", i + 1).isEqualTo(200);
        }
        assertThat(api.database().single("SELECT count(*) FROM order_status_changes WHERE order_id = ?::uuid",
                Long.class, ready.id()) + 1).as("History entries (Placed plus each change)").isEqualTo(LARGEST_HISTORY);
        assertThat(api.database().single("SELECT count(*) FROM outbox_events WHERE order_id = ?::uuid", Long.class,
                ready.id())).as("events").isEqualTo(LARGEST_EVENTS);
        assertEventTimesAdvance(ready.tracking());
        Instant at = t0();
        for (int pass = 0; pass < 200 && unsent(ready.tracking()) > 0; pass++) {
            runOnce(at);
            at = at.plusSeconds(1);
        }
        assertThat(unsent(ready.tracking())).as("deliveries of Order L not yet SENT").isZero();
        assertThat(api.database().single("SELECT count(*) FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id WHERE e.order_id = ?::uuid AND d.state = 'SENT'", Long.class,
                ready.id())).as("Order L deliveries").isEqualTo(MAX_READ_ITEMS);
        return ready;
    }

    /** Events without deliveries plus deliveries not {@code SENT}, of one Order. */
    private long unsent(String tracking) throws SQLException {
        return api.database().single("SELECT (SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND NOT EXISTS (SELECT 1 FROM notification_deliveries d "
                + "WHERE d.outbox_event_id = e.id)) + (SELECT count(*) FROM notification_deliveries d "
                + "JOIN outbox_events e ON e.id = d.outbox_event_id JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ? AND d.state <> 'SENT')", Long.class, tracking, tracking);
    }

    private static OffsetDateTime offset(Instant value) {
        return value == null ? null : OffsetDateTime.ofInstant(value, ZoneOffset.UTC);
    }

    /** Application-clock bounds around a call, truncated to microseconds; {@code after} rounded up. */
    record Window(Instant before, Instant after) {
        static Instant floor(Instant value) { return value.truncatedTo(ChronoUnit.MICROS); }

        static Instant ceiling(Instant value) {
            var floor = floor(value);
            return floor.equals(value) ? floor : floor.plus(1, ChronoUnit.MICROS);
        }

        boolean contains(Instant at) { return !at.isBefore(before) && !at.isAfter(after); }
    }

    /** The application clock (the injected {@code Clock} bean). */
    Instant applicationNow() { return api.application().bean(java.time.Clock.class).instant(); }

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
