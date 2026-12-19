package bd.mediwish.catalog;

import bd.mediwish.order.WorkQueueTestRead;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT helper (e2e plan section 5, 3.1 and 4): the work-queue route, its exact C2 body check (the JVM twin of the
 * Node {@code expectWorkQueues}), SQL time control for one Order ({@link #ageBy}, {@link #ageTo}, {@link #atBoundary}),
 * an independent SQL oracle of every queue (restated from each ticket's rule, never concatenated from the production
 * filter constants), count parity with the staff Order list, the close-out paths, the failed-message routine, the
 * read-only table fingerprint, the whole-request statement count and the bulk fixtures. Everything goes through the real
 * HTTP API and real PostgreSQL; the only production-adjacent type used is the public test-tree helper
 * {@link WorkQueueTestRead}. No application clock is involved: ages are moved in SQL (Ticket 50's {@code shiftOrderTo}
 * technique), so the database is the one time source.
 */
final class WorkQueueTestApi {
    static final String ROUTE = "/api/staff/work-queues";
    /** C2: the keys of the {@code 200} body, in order. */
    static final List<String> KEYS = List.of("asOf", "agingBoundaryHours", "queues", "deliveryLoad");
    /** D3: the ten queues, in contract order. */
    static final List<String> QUEUES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
            "FAILED_DELIVERY", "REVIEW", "CASH_TO_RECORD", "REFUNDS", "REFUNDS_TO_SEND", "MESSAGES");
    /** The five queues that count Orders by current status. */
    static final List<String> STATUS_QUEUES = QUEUES.subList(0, 5);
    static final List<String> QUEUE_KEYS = List.of("queue", "count", "oldestSince", "aging");
    static final List<String> LOAD_KEYS = List.of("people", "totalPeople");
    static final List<String> PERSON_KEYS = List.of("username", "ready", "out");
    /** C2: the delivery-load cap. */
    static final int LOAD_LIMIT = 50;
    /** The default boundaries (D5). */
    static final List<Integer> DEFAULT_BOUNDARIES = List.of(24, 72);
    /** C6: the staff-list filter whose {@code totalItems} equals each queue's count; {@code OUT_FOR_DELIVERY} has none. */
    static final Map<String, String> FILTERS;
    /** Keys that must never appear at any depth of the body (D14, AC4). */
    static final List<String> FORBIDDEN_KEYS = List.of("id", "orderId", "trackingNumber", "userId", "customerId",
            "customerUserId", "recipientName", "mobile", "email", "address", "addressLine", "lines", "payment", "stock",
            "product", "products", "sku", "search", "searches", "visits", "sessions", "funnel", "version");

    static {
        var filters = new LinkedHashMap<String, String>();
        filters.put("PLACED", "?status=PLACED");
        filters.put("CONFIRMED", "?status=CONFIRMED");
        filters.put("READY_FOR_DELIVERY", "?status=READY_FOR_DELIVERY");
        filters.put("OUT_FOR_DELIVERY", null);
        filters.put("FAILED_DELIVERY", "?status=FAILED_DELIVERY");
        filters.put("REVIEW", "?review=PENDING");
        filters.put("CASH_TO_RECORD", "?collection=DUE");
        filters.put("REFUNDS", "?refund=PENDING");
        filters.put("REFUNDS_TO_SEND", "?refund=APPROVED");
        filters.put("MESSAGES", "?messages=FAILED");
        FILTERS = Collections.unmodifiableMap(filters);
    }

    private static final Pattern INSTANT = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.([0-9]{3}|[0-9]{6}|[0-9]{9}))?Z");
    private static final Pattern TRACKING_SHAPE = Pattern.compile(CheckoutApi.TRACKING);
    private static final Pattern INTERVAL = Pattern.compile(
            "[0-9]{1,15} (microseconds|milliseconds|seconds|minutes|hours|days)");
    private static final JsonMapper JSON = JsonMapper.builder().build();
    /** Tagged on every bulk clone, so the clones (and only they) are deleted by SQL. */
    private static final String ORDER_CLONE_TAG = "repeat('c', 64)";
    private static final String PERSON_CLONE_TAG = "repeat('d', 64)";
    private static final long CLONE_BASE = 0x0F000000L;

    /**
     * One table of {@link #ageStatements()}: the Order key column and every timestamp column moved back by the same
     * interval (e2e plan section 3.1). {@code outbox_events} and {@code notification_deliveries} are never listed.
     */
    record Shift(String table, String key, List<String> columns) {
        String sql() {
            var set = new ArrayList<String>();
            for (String column : columns) set.add(column + " = " + column + " - ?::interval");
            return "UPDATE " + table + " SET " + String.join(", ", set) + " WHERE " + key + " = ?::uuid";
        }
    }

    static final List<Shift> SHIFTS = List.of(
            new Shift("orders", "id", List.of("placed_at", "dispatched_at")),
            new Shift("order_status_changes", "order_id", List.of("occurred_at")),
            new Shift("order_reviews", "order_id", List.of("occurred_at")),
            new Shift("order_assignments", "order_id", List.of("occurred_at")),
            new Shift("order_revisions", "order_id", List.of("occurred_at")),
            new Shift("cancellation_requests", "order_id", List.of("requested_at")),
            new Shift("cancellation_request_notes", "order_id", List.of("noted_at")),
            new Shift("refund_requests", "order_id", List.of("requested_at", "decided_at")),
            new Shift("cod_collections", "order_id", List.of("collected_at", "recorded_at")),
            new Shift("refunds", "order_id", List.of("recorded_at")));

    /** Tables a read may legitimately change: sessions' last use, refresh rotation and the background workers' rows. */
    private static final List<String> VOLATILE = List.of("user_sessions", "user_session_refresh_tokens", "outbox_events",
            "notification_deliveries");

    private final DiscountTestApi api;
    private final CheckoutApi checkout;
    private final NotificationTestApi notifications;
    private final ManualReviewTestApi review;
    private final DispatchTestApi dispatch;
    private final DeliveryOutcomeTestApi outcomes;
    private final CodCollectionTestApi collections;
    private final RefundTestApi refunds;
    private final CancellationTestApi cancels;
    private final CatalogTestApi.Actor staff;
    private final DispatchTestApi.Person assignee;
    private Templates templates;
    /** The number of Order clones made so far: each clone's Tracking Number is derived from its number. */
    private long cloned;

    /**
     * {@code staff} (a Moderator) builds, confirms, readies and closes fixture Orders; {@code assignee} delivers the
     * ones a case does not give another person. Build the whole chain with {@link #stack}.
     */
    WorkQueueTestApi(DiscountTestApi api, NotificationTestApi notifications, RefundTestApi refunds,
                     CancellationTestApi cancels, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee) {
        this.api = api;
        this.notifications = notifications;
        this.refunds = refunds;
        this.collections = refunds.collections();
        this.cancels = cancels;
        this.outcomes = cancels.outcomes();
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.checkout = review.checkout();
        this.staff = staff;
        this.assignee = assignee;
    }

    /** The whole helper chain the Ticket 48 ITs share, built on one started application. */
    record Stack(DiscountTestApi api, CheckoutApi checkout, NotificationTestApi notifications, ManualReviewTestApi review,
                 DispatchTestApi dispatch, DeliveryOutcomeTestApi outcomes, CodCollectionTestApi collections,
                 RefundTestApi refunds, CancellationTestApi cancels, OrderRevisionTestApi revisions,
                 CancellationRequestTestApi requests, CatalogTestApi.Actor moderator, CatalogTestApi.Actor admin,
                 DispatchTestApi.Person assignee, WorkQueueTestApi work) {}

    /** Builds the chain over {@code api}, which must have been started with {@link ControlledNotificationProviders}. */
    static Stack stack(DiscountTestApi api) throws Exception {
        var checkout = new CheckoutApi(api);
        var notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        var dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        var collections = new CodCollectionTestApi(outcomes);
        var refunds = new RefundTestApi(collections, outcomes);
        var cancels = new CancellationTestApi(outcomes);
        var revisions = new OrderRevisionTestApi(cancels);
        var requests = new CancellationRequestTestApi(cancels);
        var moderator = api.actor("MODERATOR");
        var admin = checkout.admin();
        var assignee = dispatch.deliveryPerson();
        var work = new WorkQueueTestApi(api, notifications, refunds, cancels, moderator, assignee);
        return new Stack(api, checkout, notifications, review, dispatch, outcomes, collections, refunds, cancels,
                revisions, requests, moderator, admin, assignee, work);
    }

    DiscountTestApi api() { return api; }

    // ---- The route ----

    /** {@code GET /api/staff/work-queues} as {@code actor} (no actor: no Bearer token). */
    HttpResponse<String> read(CatalogTestApi.Actor actor) throws Exception {
        return api.send("GET", ROUTE, actor, null);
    }

    /** A {@code 200} read whose body passes {@link #expectWorkQueues(Map)}. */
    Map<String, Object> body(CatalogTestApi.Actor actor) throws Exception {
        var response = read(actor);
        assertThat(response.statusCode()).as("work-queue read").isEqualTo(200);
        return expectWorkQueues(response);
    }

    /** One accepted body and the database times read just before and just after the request. */
    record Bracketed(Map<String, Object> body, Instant before, Instant after) {}

    /** A read whose {@code asOf} is asserted to lie between two {@link #dbNow()} readings (a JVM clock would fail under skew). */
    Bracketed bracketed(CatalogTestApi.Actor actor) throws Exception {
        Instant before = dbNow();
        var body = body(actor);
        Instant after = dbNow();
        assertThat(asOf(body)).as("asOf is the database time of the read").isBetween(before, after);
        return new Bracketed(body, before, after);
    }

    /** The request with a path, method and query sent byte for byte: no normalization and no response header asserted. */
    HttpResponse<String> raw(CatalogTestApi.Actor actor, String query, String method) throws Exception {
        return rawPath(method, ROUTE + query, actor);
    }

    /** As {@link #raw} for a whole path (and query), for path-shape probes such as {@code /api/staff/work-queues/}. */
    HttpResponse<String> rawPath(String method, String path, CatalogTestApi.Actor actor) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .method(method, HttpRequest.BodyPublishers.noBody());
            if (actor != null) request.header("Authorization", "Bearer " + actor.token());
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    /** What a hand-written HTTP/1.1 request returned. */
    record Raw(int status, Map<String, List<String>> headers, String body) {
        String header(String name) {
            var values = headers.get(name.toLowerCase(java.util.Locale.ROOT));
            return values == null || values.isEmpty() ? null : values.getFirst();
        }
    }

    /**
     * A request written to the socket exactly as given, so a request target the HTTP client would rewrite (a bare
     * trailing {@code ?}, D2) reaches Tomcat unchanged. The connection closes after the answer.
     */
    Raw socket(String method, String target, CatalogTestApi.Actor actor) throws IOException {
        URI base = api.application().uri("/");
        try (var socket = new Socket(base.getHost(), base.getPort())) {
            socket.setSoTimeout(10_000);
            var request = new StringBuilder(method).append(' ').append(target).append(" HTTP/1.1\r\nHost: ")
                    .append(base.getHost()).append(':').append(base.getPort()).append("\r\nConnection: close\r\n");
            if (actor != null) request.append("Authorization: Bearer ").append(actor.token()).append("\r\n");
            request.append("Content-Length: 0\r\n\r\n");
            socket.getOutputStream().write(request.toString().getBytes(StandardCharsets.US_ASCII));
            socket.getOutputStream().flush();
            String text = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int split = text.indexOf("\r\n\r\n");
            String head = split < 0 ? text : text.substring(0, split);
            String body = split < 0 ? "" : text.substring(split + 4);
            String[] lines = head.split("\r\n");
            int status = Integer.parseInt(lines[0].split(" ", 3)[1]);
            var headers = new HashMap<String, List<String>>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon < 0) continue;
                headers.computeIfAbsent(lines[i].substring(0, colon).trim().toLowerCase(java.util.Locale.ROOT),
                        key -> new ArrayList<>()).add(lines[i].substring(colon + 1).trim());
            }
            return new Raw(status, headers, body);
        }
    }

    // ---- The C2 body check (JVM twin of the Node expectWorkQueues) ----

    /** The {@code 200} answer: JSON content type, then {@link #expectWorkQueues(Map)}; returns the parsed body. */
    static Map<String, Object> expectWorkQueues(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("status").isEqualTo(200);
        assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(type ->
                assertThat(type).startsWith("application/json"));
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        return expectWorkQueues(json(response));
    }

    /**
     * The C2 rules, exactly: keys and their order; {@code asOf} an instant with 0, 3, 6 or 9 digits; two positive,
     * strictly increasing boundaries; the ten queues in D3 order with exactly the four keys; {@code aging} three
     * non-negative integers that sum to {@code count}; {@code oldestSince} null exactly when {@code count} is 0;
     * {@code MESSAGES} never aged; at most 50 people with {@code ready + out >= 1}, no increase of the load down the
     * list, and {@code totalPeople >= people.length}; no forbidden or Tracking-Number-shaped key at any depth.
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> expectWorkQueues(Map<String, Object> body) {
        assertThat(new ArrayList<>(body.keySet())).as("keys").containsExactlyElementsOf(KEYS);
        assertThat(body.get("asOf")).as("asOf").isInstanceOf(String.class);
        assertThat((String) body.get("asOf")).as("asOf").matches(INSTANT);
        var boundaries = list(body.get("agingBoundaryHours"), "agingBoundaryHours");
        assertThat(boundaries).as("agingBoundaryHours").hasSize(2);
        for (Object value : boundaries) {
            assertThat(value).as("boundary").isInstanceOf(Integer.class);
            assertThat(((Integer) value)).as("boundary").isPositive();
        }
        assertThat((Integer) boundaries.get(0)).as("strictly increasing").isLessThan((Integer) boundaries.get(1));
        var queues = list(body.get("queues"), "queues");
        assertThat(queues).as("ten queues").hasSize(QUEUES.size());
        for (int i = 0; i < QUEUES.size(); i++) {
            var queue = map(queues.get(i), "queue " + i);
            String name = QUEUES.get(i);
            assertThat(new ArrayList<>(queue.keySet())).as(name + " keys").containsExactlyElementsOf(QUEUE_KEYS);
            assertThat(queue.get("queue")).as("queue name at " + i).isEqualTo(name);
            assertThat(queue.get("count")).as(name + " count").isInstanceOf(Number.class);
            long count = ((Number) queue.get("count")).longValue();
            assertThat(count).as(name + " count").isNotNegative();
            if (name.equals("MESSAGES")) {
                assertThat(queue.get("oldestSince")).as("MESSAGES is not aged").isNull();
                assertThat(queue.get("aging")).as("MESSAGES is not aged").isNull();
                continue;
            }
            var aging = list(queue.get("aging"), name + " aging");
            assertThat(aging).as(name + " aging").hasSize(3);
            long sum = 0;
            for (Object bucket : aging) {
                assertThat(bucket).as(name + " bucket").isInstanceOf(Number.class);
                assertThat(((Number) bucket).longValue()).as(name + " bucket").isNotNegative();
                sum += ((Number) bucket).longValue();
            }
            assertThat(sum).as(name + " aging sums to count").isEqualTo(count);
            if (count == 0) assertThat(queue.get("oldestSince")).as(name + " oldestSince of an empty queue").isNull();
            else {
                assertThat(queue.get("oldestSince")).as(name + " oldestSince").isInstanceOf(String.class);
                assertThat((String) queue.get("oldestSince")).as(name + " oldestSince").matches(INSTANT);
            }
        }
        var load = map(body.get("deliveryLoad"), "deliveryLoad");
        assertThat(new ArrayList<>(load.keySet())).as("deliveryLoad keys").containsExactlyElementsOf(LOAD_KEYS);
        var people = list(load.get("people"), "people");
        assertThat(people.size()).as("at most 50 people").isLessThanOrEqualTo(LOAD_LIMIT);
        long previous = Long.MAX_VALUE;
        for (Object entry : people) {
            var person = map(entry, "person");
            assertThat(new ArrayList<>(person.keySet())).as("person keys").containsExactlyElementsOf(PERSON_KEYS);
            assertThat(person.get("username")).as("username").isInstanceOf(String.class);
            assertThat((String) person.get("username")).as("username").isNotEmpty().hasSizeLessThanOrEqualTo(50);
            assertThat(person.get("ready")).as("ready").isInstanceOf(Number.class);
            assertThat(person.get("out")).as("out").isInstanceOf(Number.class);
            long ready = ((Number) person.get("ready")).longValue();
            long out = ((Number) person.get("out")).longValue();
            assertThat(ready).as("ready").isNotNegative();
            assertThat(out).as("out").isNotNegative();
            assertThat(ready + out).as("a listed person carries load").isPositive();
            assertThat(ready + out).as("the load does not increase down the list").isLessThanOrEqualTo(previous);
            previous = ready + out;
        }
        assertThat(load.get("totalPeople")).as("totalPeople").isInstanceOf(Number.class);
        assertThat(((Number) load.get("totalPeople")).longValue()).as("totalPeople covers the listed people")
                .isGreaterThanOrEqualTo(people.size());
        assertNoForbiddenKeys(body);
        return body;
    }

    /** No key at any depth is forbidden (D14, AC4) or shaped like a Tracking Number. */
    static void assertNoForbiddenKeys(Object value) {
        if (value instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                assertThat(FORBIDDEN_KEYS).as("forbidden key %s", key).doesNotContain(key);
                assertThat(TRACKING_SHAPE.matcher(key).matches()).as("a Tracking-Number-shaped key").isFalse();
                assertNoForbiddenKeys(entry.getValue());
            }
        } else if (value instanceof List<?> list) {
            list.forEach(WorkQueueTestApi::assertNoForbiddenKeys);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value, String what) {
        assertThat(value).as(what).isInstanceOf(Map.class);
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object value, String what) {
        assertThat(value).as(what).isInstanceOf(List.class);
        return (List<Object>) value;
    }

    /** Parses a JSON object (the text {@link #atBoundary} returns). */
    @SuppressWarnings("unchecked")
    static Map<String, Object> parse(String text) {
        return JSON.readValue(text, Map.class);
    }

    // ---- Reading a body ----

    static Instant asOf(Map<String, Object> body) { return Instant.parse((String) body.get("asOf")); }

    static List<Integer> boundaries(Map<String, Object> body) {
        return list(body.get("agingBoundaryHours"), "agingBoundaryHours").stream().map(v -> ((Number) v).intValue()).toList();
    }

    static Map<String, Object> queue(Map<String, Object> body, String name) {
        for (Object entry : list(body.get("queues"), "queues")) {
            var queue = map(entry, "queue");
            if (name.equals(queue.get("queue"))) return queue;
        }
        throw new AssertionError("No queue " + name);
    }

    static long count(Map<String, Object> body, String name) { return ((Number) queue(body, name).get("count")).longValue(); }

    /** Each queue's count, in D3 order. */
    static Map<String, Long> counts(Map<String, Object> body) {
        var counts = new LinkedHashMap<String, Long>();
        for (String name : QUEUES) counts.put(name, count(body, name));
        return counts;
    }

    /** The queue's {@code oldestSince}, or null. */
    static Instant oldest(Map<String, Object> body, String name) {
        Object value = queue(body, name).get("oldestSince");
        return value == null ? null : Instant.parse((String) value);
    }

    /** The queue's three bucket counts, or null for {@code MESSAGES}. */
    static List<Long> aging(Map<String, Object> body, String name) {
        Object value = queue(body, name).get("aging");
        return value == null ? null : list(value, "aging").stream().map(v -> ((Number) v).longValue()).toList();
    }

    static List<Map<String, Object>> people(Map<String, Object> body) {
        return list(map(body.get("deliveryLoad"), "deliveryLoad").get("people"), "people").stream()
                .map(entry -> map(entry, "person")).toList();
    }

    static long totalPeople(Map<String, Object> body) {
        return ((Number) map(body.get("deliveryLoad"), "deliveryLoad").get("totalPeople")).longValue();
    }

    /** The listed person's entry, or null when not listed. */
    static Map<String, Object> person(Map<String, Object> body, String username) {
        return people(body).stream().filter(entry -> username.equals(entry.get("username"))).findFirst().orElse(null);
    }

    /** {@code after - before} per queue count (the fixture's own contribution, for the shared-schema delta rule). */
    static Map<String, Long> delta(Map<String, Object> before, Map<String, Object> after) {
        var delta = new LinkedHashMap<String, Long>();
        for (String name : QUEUES) delta.put(name, count(after, name) - count(before, name));
        return delta;
    }

    /** The body without {@code asOf}: Admin and Moderator bodies are identical apart from it. */
    static Map<String, Object> withoutAsOf(Map<String, Object> body) {
        var copy = new LinkedHashMap<>(body);
        copy.remove("asOf");
        return copy;
    }

    /** Both roles read; the bodies are identical apart from {@code asOf}; returns the Moderator's. */
    Map<String, Object> bothRoles(CatalogTestApi.Actor moderator, CatalogTestApi.Actor admin) throws Exception {
        var forModerator = body(moderator);
        var forAdmin = body(admin);
        assertThat(withoutAsOf(forAdmin)).as("Admin and Moderator bodies").isEqualTo(withoutAsOf(forModerator));
        return forModerator;
    }

    // ---- Database time and time control ----

    /** The database clock now ({@code clock_timestamp()}), microsecond precision. */
    Instant dbNow() throws SQLException {
        return api.database().single("SELECT clock_timestamp()", OffsetDateTime.class).toInstant();
    }

    /** The statements {@link #ageBy} runs, one per table of section 3.1, each with one interval per column and the id last. */
    static List<String> ageStatements() { return SHIFTS.stream().map(Shift::sql).toList(); }

    /** {@code interval} as PostgreSQL text: a positive whole number of microseconds. */
    static String interval(Duration delta) {
        if (delta == null) throw new IllegalArgumentException("A shift needs a duration");
        if (delta.isNegative() || delta.isZero()) throw new IllegalArgumentException("A shift must be positive");
        return (delta.toNanos() / 1_000) + " microseconds";
    }

    /** Refuses a malformed interval text ({@code "30 hours"}-style: a positive count and a unit) and a malformed id. */
    static String checkedInterval(String interval) {
        if (interval == null || !INTERVAL.matcher(interval).matches() || interval.startsWith("0 ")) {
            throw new IllegalArgumentException("A shift is a positive count and a unit");
        }
        return interval;
    }

    static String checkedId(String orderId) {
        if (orderId == null) throw new IllegalArgumentException("An Order id is required");
        try {
            return UUID.fromString(orderId).toString();
        } catch (IllegalArgumentException malformed) {
            throw new IllegalArgumentException("An Order id is a UUID");
        }
    }

    /**
     * Moves every timestamp of one Order back by {@code delta} in one transaction, preserving the order of its events
     * and every CHECK (equal shifts keep {@code collected_at <= recorded_at}). Asserts exactly one {@code orders} row
     * matched; refuses an unknown id, a null id and a non-positive or malformed interval.
     */
    void ageBy(String orderId, Duration delta) throws SQLException {
        ageBy(orderId, interval(delta));
    }

    void ageBy(String orderId, String interval) throws SQLException {
        String id = checkedId(orderId);
        String shift = checkedInterval(interval);
        try (var connection = api.database().connect()) {
            connection.setAutoCommit(false);
            try {
                shift(connection, id, shift);
                connection.commit();
            } catch (RuntimeException | SQLException | Error failure) {
                connection.rollback();
                throw failure;
            }
        }
    }

    private static void shift(Connection connection, String id, String interval) throws SQLException {
        boolean first = true;
        for (Shift shift : SHIFTS) {
            try (var statement = connection.prepareStatement(shift.sql())) {
                int at = 1;
                for (int i = 0; i < shift.columns().size(); i++) statement.setString(at++, interval);
                statement.setString(at, id);
                int rows = statement.executeUpdate();
                if (first) {
                    if (rows != 1) throw new IllegalArgumentException("Expected exactly one Order, matched " + rows);
                    first = false;
                }
            }
        }
    }

    /**
     * The table and column that hold a queue's anchor (D4): {@code placed_at} of the Order for Order queues,
     * {@code requested_at} of the pending request for {@code REFUNDS}, {@code decided_at} of the approved request for
     * {@code REFUNDS_TO_SEND}. {@code MESSAGES} has none.
     */
    record Anchor(String table, String column, String key, String condition) {
        String read(String idParameter) {
            return "SELECT " + column + " FROM " + table + " WHERE " + key + " = " + idParameter + condition;
        }

        String set(String expression, String id) {
            return "UPDATE " + table + " SET " + column + " = " + expression + " WHERE " + key + " = '" + checkedId(id)
                    + "'::uuid" + condition;
        }
    }

    static Anchor anchor(String queue) {
        return switch (queue) {
            case "PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "REVIEW",
                 "CASH_TO_RECORD" -> new Anchor("orders", "placed_at", "id", "");
            case "REFUNDS" -> new Anchor("refund_requests", "requested_at", "order_id", " AND state = 'PENDING_REVIEW'");
            case "REFUNDS_TO_SEND" -> new Anchor("refund_requests", "decided_at", "order_id", " AND state = 'APPROVED'");
            default -> throw new IllegalArgumentException("Queue " + queue + " has no age anchor");
        };
    }

    /**
     * {@link #ageBy} with the shift chosen so the queue's anchor becomes {@code now() - age} at the update (one
     * transaction, one {@code now()}); returns that database time, so a row can assert its read came within its slack.
     * Refuses an anchor already older than the target.
     */
    Instant ageTo(String orderId, String queue, Duration age) throws SQLException {
        String id = checkedId(orderId);
        if (age == null || age.isNegative()) throw new IllegalArgumentException("An age is not negative");
        var anchor = anchor(queue);
        try (var connection = api.database().connect()) {
            connection.setAutoCommit(false);
            try {
                String delta;
                Instant at;
                try (var statement = connection.prepareStatement("SELECT ((" + anchor.read("?::uuid")
                        + ") - (now() - ?::interval))::text, now()")) {
                    statement.setString(1, id);
                    statement.setString(2, interval(age.isZero() ? Duration.ofNanos(1_000) : age));
                    try (var result = statement.executeQuery()) {
                        if (!result.next() || result.getString(1) == null) {
                            throw new IllegalArgumentException("No anchor for " + queue + " on that Order");
                        }
                        delta = result.getString(1);
                        at = result.getObject(2, OffsetDateTime.class).toInstant();
                    }
                }
                if (delta.startsWith("-") || delta.equals("00:00:00")) {
                    throw new IllegalArgumentException("The anchor is already older than the target age");
                }
                shift(connection, id, delta);
                connection.commit();
                return at;
            } catch (RuntimeException | SQLException | Error failure) {
                connection.rollback();
                throw failure;
            }
        }
    }

    /**
     * Exact boundary equality (IT-48-04 rows c and g): runs each native {@code statements} entry and then the service's
     * {@code read()} in <em>one</em> transaction through {@link WorkQueueTestRead#readAfter}, which always rolls back;
     * returns the parsed body. Nothing is left behind.
     */
    Map<String, Object> atBoundary(String... statements) {
        return parse(WorkQueueTestRead.readAfter(api.application(), statements));
    }

    /** A statement that sets the queue's anchor to {@code now() - offset} (or {@code + offset} when {@code future}). */
    static String anchorAtNow(String orderId, String queue, Duration offset, boolean future) {
        return anchor(queue).set("now() " + (future ? "+" : "-") + " interval '" + interval(offset) + "'", orderId);
    }

    /** As {@link #anchorAtNow} for a whole-hour age plus a number of microseconds (the +1 microsecond margin of row c). */
    static String anchorAtNow(String orderId, String queue, Duration offset, Duration extra) {
        return anchor(queue).set("now() - interval '" + interval(offset) + "' + interval '" + interval(extra) + "'",
                orderId);
    }

    // ---- The independent oracle ----

    /**
     * One statement on a connection without the shared {@code socketTimeout=3}: the volume statements and the oracle over
     * thousands of rows legitimately run longer than the 3 s the reads under test are held to (as {@code seedVolume} does).
     */
    private int update(String sql, Object... parameters) throws SQLException {
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var statement = connection.prepareStatement(sql)) {
                for (int i = 0; i < parameters.length; i++) statement.setObject(i + 1, parameters[i]);
                return statement.executeUpdate();
            }
        }
    }

    /** {@link #update} for a query: maps every row. */
    private <T> List<T> query(String sql, bd.mediwish.testsupport.TestDatabase.Row<T> row, Object... parameters)
            throws SQLException {
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var statement = connection.prepareStatement(sql)) {
                for (int i = 0; i < parameters.length; i++) statement.setObject(i + 1, parameters[i]);
                try (var result = statement.executeQuery()) {
                    var rows = new ArrayList<T>();
                    while (result.next()) rows.add(row.map(result));
                    return rows;
                }
            }
        }
    }


    /** One queue as the oracle computes it. */
    record Figure(long count, Instant oldest, List<Long> aging) {}

    /** One delivery person's load as the oracle computes it. */
    record Load(String username, long ready, long out) {}

    /** The oracle's delivery load: the listed people (at most 50) and the number of people with load. */
    record LoadFigure(List<Load> people, long total) {}

    private static final String OPEN = "SELECT q, since FROM ("
            // Status queues: current status, no date filter.
            + "SELECT o.status AS q, o.placed_at AS since FROM orders o WHERE o.status IN ('PLACED', 'CONFIRMED', "
            + "'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY') "
            // Review (Ticket 37 rule, restated): open status, a flagged line, no rejection, no approval of the current contents.
            + "UNION ALL SELECT 'REVIEW', o.placed_at FROM orders o WHERE o.status IN ('PLACED', 'CONFIRMED', "
            + "'READY_FOR_DELIVERY') AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id "
            + "AND l.require_validation = true) AND NOT EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id "
            + "AND r.decision = 'REJECTED') AND NOT EXISTS (SELECT 1 FROM order_reviews a WHERE a.order_id = o.id "
            + "AND a.decision = 'APPROVED' AND a.contents_revision = o.contents_revision) "
            // Cash to record (Ticket 42): Delivered with no active collection.
            + "UNION ALL SELECT 'CASH_TO_RECORD', o.placed_at FROM orders o WHERE o.status = 'DELIVERED' "
            + "AND (SELECT count(*) FROM cod_collections c WHERE c.order_id = o.id AND c.voided_at IS NULL) = 0 "
            // Refunds to review and to send (Tickets 35 and 36): each request's own anchor.
            + "UNION ALL SELECT 'REFUNDS', rq.requested_at FROM refund_requests rq WHERE rq.state = 'PENDING_REVIEW' "
            + "UNION ALL SELECT 'REFUNDS_TO_SEND', rq.decided_at FROM refund_requests rq WHERE rq.state = 'APPROVED' "
            // Failed messages (Ticket 52): Orders with a FAILED or UNKNOWN delivery not followed up; not aged.
            + "UNION ALL SELECT 'MESSAGES', CAST(NULL AS timestamptz) FROM orders o WHERE o.id IN (SELECT e.order_id "
            + "FROM outbox_events e JOIN notification_deliveries d ON d.outbox_event_id = e.id "
            + "WHERE d.state IN ('FAILED', 'UNKNOWN') AND d.followed_up_at IS NULL)) items";

    /**
     * Every queue by direct SQL, with the buckets of age against {@code asOf} (age under the first boundary; from the
     * first up to the second; the second and older: a boundary falls in the older bucket). Status counts also come from
     * {@code GROUP BY status} and must agree with the rows.
     */
    Map<String, Figure> oracle(Instant asOf, List<Integer> boundaries) throws SQLException {
        var rows = query(OPEN, row -> {
            OffsetDateTime since = row.getObject(2, OffsetDateTime.class);
            return Map.entry(row.getString(1), since == null ? Instant.EPOCH.minusSeconds(1) : since.toInstant());
        });
        var byStatus = new HashMap<String, Long>();
        query("SELECT status, count(*) FROM orders GROUP BY status", row -> byStatus.put(row.getString(1),
                row.getLong(2)));
        var figures = new LinkedHashMap<String, Figure>();
        for (String name : QUEUES) {
            var since = rows.stream().filter(row -> row.getKey().equals(name)).map(Map.Entry::getValue).toList();
            if (name.equals("MESSAGES")) {
                figures.put(name, new Figure(since.size(), null, null));
                continue;
            }
            if (STATUS_QUEUES.contains(name)) {
                assertThat((long) since.size()).as("GROUP BY status agrees for " + name)
                        .isEqualTo(byStatus.getOrDefault(name, 0L));
            }
            long[] buckets = new long[3];
            Instant oldest = null;
            for (Instant instant : since) {
                Duration age = Duration.between(instant, asOf);
                if (age.compareTo(Duration.ofHours(boundaries.get(0))) < 0) buckets[0]++;
                else if (age.compareTo(Duration.ofHours(boundaries.get(1))) < 0) buckets[1]++;
                else buckets[2]++;
                if (oldest == null || instant.isBefore(oldest)) oldest = instant;
            }
            figures.put(name, new Figure(since.size(), oldest, List.of(buckets[0], buckets[1], buckets[2])));
        }
        return figures;
    }

    /** The oracle at the body's own {@code asOf} and boundaries. */
    Map<String, Figure> oracle(Map<String, Object> body) throws SQLException {
        return oracle(asOf(body), boundaries(body));
    }

    /** People with Ready or Out Orders, most loaded first, ties by username in code-point order, at most 50. */
    LoadFigure loadOracle() throws SQLException {
        var all = new ArrayList<>(query("SELECT u.username, "
                + "sum(CASE WHEN o.status = 'READY_FOR_DELIVERY' THEN 1 ELSE 0 END), "
                + "sum(CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN 1 ELSE 0 END) "
                + "FROM orders o JOIN users u ON u.id = o.delivery_person_user_id "
                + "WHERE o.status IN ('READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY') GROUP BY u.id, u.username",
                row -> new Load(row.getString(1), row.getLong(2), row.getLong(3))));
        all.sort(Comparator.comparingLong((Load load) -> load.ready() + load.out()).reversed()
                .thenComparing(Load::username));
        return new LoadFigure(List.copyOf(all.subList(0, Math.min(LOAD_LIMIT, all.size()))), all.size());
    }

    /**
     * Section 8.1 preamble: every queue's count, oldest instant and buckets, and the delivery load, equal the oracle
     * for this body.
     */
    void expectOracle(Map<String, Object> body) throws SQLException {
        var expected = oracle(body);
        for (String name : QUEUES) {
            var figure = expected.get(name);
            assertThat(count(body, name)).as(name + " count").isEqualTo(figure.count());
            assertThat(oldest(body, name)).as(name + " oldestSince").isEqualTo(figure.oldest());
            assertThat(aging(body, name)).as(name + " aging").isEqualTo(figure.aging());
        }
        var load = loadOracle();
        assertThat(totalPeople(body)).as("totalPeople").isEqualTo(load.total());
        var listed = people(body);
        assertThat(listed).as("people").hasSize(load.people().size());
        for (int i = 0; i < listed.size(); i++) {
            assertThat(listed.get(i)).as("person " + i).containsEntry("username", load.people().get(i).username())
                    .containsEntry("ready", (int) load.people().get(i).ready())
                    .containsEntry("out", (int) load.people().get(i).out());
        }
    }

    // ---- Count parity with the staff list ----

    /** {@code totalItems} of {@code GET /api/staff/orders<filter>} (C6). */
    long listTotal(CatalogTestApi.Actor actor, String filter) throws Exception {
        var response = checkout.staffQueue(actor, filter);
        assertThat(response.statusCode()).as("staff list " + filter).isEqualTo(200);
        return ((Number) json(response).get("totalItems")).longValue();
    }

    /** Every queue but {@code OUT_FOR_DELIVERY} equals its tab's {@code totalItems}; the caller guarantees no write in between. */
    void expectParity(CatalogTestApi.Actor actor, Map<String, Object> body) throws Exception {
        for (var entry : FILTERS.entrySet()) {
            if (entry.getValue() == null) continue;
            assertThat(count(body, entry.getKey())).as(entry.getKey() + " equals its tab").isEqualTo(
                    listTotal(actor, entry.getValue()));
        }
    }

    /**
     * The checks that follow every row of IT-48-01..05 (section 8.1): a validated Moderator body, the Admin body
     * identical apart from {@code asOf}, every figure equal to the oracle and every count equal to its tab. Returns the body.
     */
    Map<String, Object> verified(CatalogTestApi.Actor moderator, CatalogTestApi.Actor admin) throws Exception {
        var body = bothRoles(moderator, admin);
        expectOracle(body);
        expectParity(moderator, body);
        return body;
    }

    // ---- Close-out paths (section 4) ----

    /** {@link #closeOut(ManualReviewTestApi.Placed, DispatchTestApi.Person)} for an Order the default assignee carries. */
    void closeOut(ManualReviewTestApi.Placed order) throws Exception { closeOut(order, assignee); }

    /**
     * Takes the Order out of every queue by the path its current status allows (support cannot cancel an Out or a Failed
     * delivery Order): open failed messages are followed up; a pending refund request is rejected and an approved one
     * recorded; Placed, Confirmed, Ready and flagged Orders are cancelled by support (or the review rejected); an Out
     * Order is Delivered by {@code assignee} and its collection recorded; a Failed delivery Order is Returned; a
     * Delivered Order without a collection gets one recorded. Terminal Orders are left alone.
     */
    void closeOut(ManualReviewTestApi.Placed order, DispatchTestApi.Person assignee) throws Exception {
        closeMessages(order);
        closeRefund(order);
        String id = order.id();
        switch (collections.status(id)) {
            case "PLACED", "CONFIRMED", "READY_FOR_DELIVERY" -> {
                long version = review.version(id);
                var cancelled = cancels.staffCancel(staff, id, version, CancellationTestApi.REASON);
                if (cancelled.statusCode() != 200) {
                    assertThat(review.reject(staff, id, version, "Synthetic reason").statusCode()).as("review reject")
                            .isEqualTo(200);
                }
            }
            case "OUT_FOR_DELIVERY" -> {
                assertThat(outcomes.delivered(assignee.session(), id, review.version(id)).statusCode())
                        .as("delivered").isEqualTo(200);
                collections.recorded(staff, id, null, null);
            }
            case "FAILED_DELIVERY" -> assertThat(outcomes.returned(staff, id, review.version(id)).statusCode())
                    .as("returned").isEqualTo(200);
            case "DELIVERED" -> {
                if (collections.activeRows(id).isEmpty()) collections.recorded(staff, id, null, null);
            }
            default -> { }
        }
    }

    /** Rejects a pending refund request and records an approved one; nothing when the Order has none open. */
    void closeRefund(ManualReviewTestApi.Placed order) throws Exception {
        var rows = refunds.refundRows(order.id());
        if (rows.isEmpty()) return;
        var open = rows.getLast();
        if (RefundTestApi.PENDING.equals(open.state())) {
            refunds.rejected(staff, order.id(), RefundTestApi.REJECTION);
        } else if (RefundTestApi.APPROVED.equals(open.state())) {
            refunds.recordedRefund(staff, order.id(), open.approvedAmount(), null);
        }
    }

    /** Follows up every open failed message of the Order (Ticket 52); nothing when none is open. */
    void closeMessages(ManualReviewTestApi.Placed order) throws Exception {
        var shown = notifications.staffMessages(staff, order.id());
        var open = NotificationTestApi.openTriples(shown);
        if (!open.isEmpty()) notifications.followUp(staff, order.id(), NotificationTestApi.triples(open));
    }

    /** The Order's status and open-queue reads close out in {@code finally}: swallows nothing, so a leak is loud. */
    void closeAll(List<ManualReviewTestApi.Placed> orders, DispatchTestApi.Person assignee) throws Exception {
        for (var order : orders) closeOut(order, assignee);
    }

    // ---- The failed-message routine (section 4) ----

    /** Creates the target event (places the Order, or makes the one transition) and returns the Order's Tracking Number. */
    @FunctionalInterface
    interface Create {
        String run() throws Exception;
    }

    /**
     * The failed-message routine, in order: drain; script the SMS channel to fail on every attempt; {@code create} the
     * target event <em>after</em> that drain and nothing else before the drive; drive exactly that event to
     * {@code FAILED}; assert the failed delivery is that Order's and that event's; drain again in {@code finally}.
     * Returns the Order's Tracking Number. A {@code MESSAGES} count is read only after this returns.
     */
    String failedMessage(String eventType, Create create) throws Exception {
        notifications.drain();
        try {
            int attempts = notifications.properties().maxAttempts();
            ControlledNotificationProviders.script("SMS",
                    Collections.nCopies(attempts, ControlledNotificationProviders.UNAVAILABLE)
                            .toArray(new ControlledNotificationProviders.Step[0]));
            String tracking = create.run();
            var drive = notifications.driveToTerminal(tracking, eventType, "SMS", NotificationTestApi.t0());
            assertThat(drive.getLast().state()).as("the target delivery fails").isEqualTo("FAILED");
            assertThat(notifications.delivery(tracking, eventType, "SMS").state()).as("stored state").isEqualTo("FAILED");
            return tracking;
        } finally {
            notifications.drain();
        }
    }

    /** {@link #failedMessage} for a freshly placed guest Order's {@code ORDER_PLACED}; returns the Order. */
    ManualReviewTestApi.Placed failedPlacedMessage() throws Exception {
        var holder = new ManualReviewTestApi.Placed[1];
        failedMessage("ORDER_PLACED", () -> {
            holder[0] = review.plain(null);
            return holder[0].tracking();
        });
        return holder[0];
    }

    // ---- Read-only evidence ----

    /**
     * One content hash per table of the run schema, except the tables a read may change by itself (sessions' last use,
     * refresh tokens, the notification outbox and deliveries): equal maps mean the reads wrote nothing else.
     */
    Map<String, String> tableHashes() throws SQLException {
        var hashes = new LinkedHashMap<String, String>();
        var tables = api.database().query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' ORDER BY table_name", row -> row.getString(1),
                api.database().schema());
        for (String table : tables) {
            if (!table.matches("[a-z][a-z0-9_]{0,62}")) throw new IllegalStateException("Unexpected table name");
            if (VOLATILE.contains(table)) continue;
            hashes.put(table, api.database().single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) "
                    + "FROM \"" + table + "\" r", String.class));
        }
        return hashes;
    }

    /** One answer and the prepared statements run while it was produced. */
    record Counted(HttpResponse<String> response, long statements) {}

    /** {@code request} and the prepared statement count of the whole request, whatever its status. */
    Counted statements(Callable<HttpResponse<String>> request) throws Exception {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var response = request.call();
        return new Counted(response, statistics.getPrepareStatementCount());
    }

    /** Prepared statements run while {@code request} is answered; the request itself is asserted {@code 200}. */
    long statementCount(Callable<HttpResponse<String>> request) throws Exception {
        var counted = statements(request);
        assertThat(counted.response().statusCode()).as("counted request").isEqualTo(200);
        return counted.statements();
    }

    // ---- Bulk fixtures (performance and cap rows) ----

    /** One real template Order per queue group; bulk fixtures clone these rows. */
    private record Templates(String flagged, String confirmed, String ready, String out, String failed, String pending,
                             String approved) {}

    /**
     * Builds the template Orders once through the real API: a flagged guest Order (Placed and Review, with its sent
     * {@code ORDER_PLACED} event), a Confirmed, a Ready, an Out and a Failed delivery Order, and a collected Order with a
     * pending and another with an approved refund request. They stay in the schema and count in their queues; the
     * unsent notification events are drained.
     */
    private Templates templates() throws Exception {
        if (templates != null) return templates;
        var plain = DispatchTestApi.Kind.PLAIN;
        String flagged = review.flagged(null).id();
        String confirmed = dispatch.confirmed(plain, null, staff).id();
        String ready = dispatch.readyOrder(plain, null, staff, assignee).id();
        String out = outcomes.outOrder(plain, null, staff, assignee).id();
        String failed = outcomes.failedOrder(plain, null, staff, assignee).id();
        String pending = refunds.pendingRequest(null, staff, assignee).id();
        String approved = refunds.approvedRequest(null, staff, assignee, "1.00").id();
        notifications.drain();
        templates = new Templates(flagged, confirmed, ready, out, failed, pending, approved);
        return templates;
    }

    /**
     * Builds the template Orders now. They stay in the queues (and the stack assignee stays a loaded person) for the life
     * of the schema, so a test that asserts deltas against a baseline calls this <em>before</em> taking the baseline.
     */
    void warmTemplates() throws Exception { templates(); }

    private static String tracking(String number) {
        return "'MW-' || upper(overlay(lpad(to_hex(" + number + "), 8, '0') PLACING '-' FROM 5 FOR 0))";
    }

    /** The jsonb overrides every cloned Order takes; {@code extra} adds more pairs (a leading comma included). */
    private static String clonedOrder(String tag, String number, String extra) {
        return "jsonb_build_object('id', ids.id, 'tracking_number', " + tracking(number) + ", 'placement_id', "
                + "gen_random_uuid(), 'request_fingerprint', " + tag + ", 'placed_at', o.placed_at - "
                + "(" + number + " % 100000) * interval '1 second'" + extra + ")";
    }

    /**
     * {@code count} synthetic open Orders in <em>every</em> queue: clones, by SQL, of the template Orders ({@code count}
     * Placed and Review Orders each with a failed message, and {@code count} each Confirmed, Ready, Out, Failed
     * delivery, and Delivered without a collection with a pending request and with an approved request). Returns the
     * generated Order ids; {@link #deleteBulkOrders()} deletes exactly them. The templates stay.
     */
    List<String> bulkOpenOrders(int count) throws Exception {
        assertThat(count).isBetween(1, 20_000);
        var t = templates();
        long from = CLONE_BASE + cloned + 1;
        cloned += 7L * count;
        long next = from;
        String[] plain = {t.confirmed(), t.ready(), t.out(), t.failed()};
        // Placed + Review + one failed message each: the order, its flagged line, its outbox event and a FAILED delivery.
        assertThat(update("WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(?, ?) g), "
                + "made AS (INSERT INTO orders SELECT r.* FROM orders o CROSS JOIN ids CROSS JOIN LATERAL jsonb_populate_record(o, " + clonedOrder(ORDER_CLONE_TAG, "ids.g", "")
                + ") r WHERE o.id = ?::uuid RETURNING id), "
                + "lines AS (INSERT INTO order_lines SELECT r.* FROM made CROSS JOIN order_lines l CROSS JOIN LATERAL jsonb_populate_record(l, jsonb_build_object('order_id', "
                + "made.id)) r WHERE l.order_id = ?::uuid RETURNING 1), "
                + "events AS (INSERT INTO outbox_events SELECT r.* FROM made CROSS JOIN outbox_events e CROSS JOIN LATERAL jsonb_populate_record(e, jsonb_build_object('id', "
                + "gen_random_uuid(), 'order_id', made.id)) r WHERE e.order_id = ?::uuid "
                + "AND e.event_type = 'ORDER_PLACED' RETURNING id) "
                + "INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, state, attempts, "
                + "next_attempt_at, claimed_until, outcome, created_at, updated_at) SELECT gen_random_uuid(), events.id, "
                + "'SMS', upper(substr(md5(events.id::text), 1, 20)), 'FAILED', 3, NULL, NULL, 'LOCAL_FAILURE', now(), "
                + "now() FROM events", next, next + count - 1, t.flagged(), t.flagged(), t.flagged())).isEqualTo(count);
        next += count;
        for (String template : plain) {
            cloneOrders(template, next, count);
            next += count;
        }
        // Delivered without a collection (Cash to record), each with one open refund request.
        cloneWithRequest(t.pending(), next, count);
        next += count;
        cloneWithRequest(t.approved(), next, count);
        return query("SELECT id::text FROM orders WHERE request_fingerprint = " + ORDER_CLONE_TAG
                + " ORDER BY placed_at, id", row -> row.getString(1));
    }

    private void cloneOrders(String template, long from, int count) throws SQLException {
        assertThat(update("WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(?, ?) g) "
                + "INSERT INTO orders SELECT r.* FROM orders o CROSS JOIN ids CROSS JOIN LATERAL jsonb_populate_record(o, " + clonedOrder(ORDER_CLONE_TAG, "ids.g", "")
                + ") r WHERE o.id = ?::uuid", from, from + count - 1, template)).isEqualTo(count);
    }

    private void cloneWithRequest(String template, long from, int count) throws SQLException {
        assertThat(update("WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(?, ?) g), "
                + "made AS (INSERT INTO orders SELECT r.* FROM orders o CROSS JOIN ids CROSS JOIN LATERAL jsonb_populate_record(o, " + clonedOrder(ORDER_CLONE_TAG, "ids.g", "")
                + ") r WHERE o.id = ?::uuid RETURNING id) "
                + "INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, "
                + "requested_at, order_version, approved_amount, decision_reason, decided_at, decided_order_version) "
                + "SELECT gen_random_uuid(), made.id, r.source, r.state, r.requested_amount, r.customer_reason, "
                + "r.requested_at, r.order_version, r.approved_amount, r.decision_reason, r.decided_at, "
                + "r.decided_order_version FROM made, refund_requests r WHERE r.order_id = ?::uuid "
                + "AND r.state IN ('PENDING_REVIEW', 'APPROVED')", from, from + count - 1, template, template))
                .isEqualTo(count);
    }

    /** Deletes the Orders {@link #bulkOpenOrders} made, with their lines, events, deliveries and requests. */
    void deleteBulkOrders() throws SQLException {
        String clones = "SELECT id FROM orders WHERE request_fingerprint = " + ORDER_CLONE_TAG;
        update("DELETE FROM notification_deliveries WHERE outbox_event_id IN (SELECT id FROM outbox_events "
                + "WHERE order_id IN (" + clones + "))");
        update("DELETE FROM outbox_events WHERE order_id IN (" + clones + ")");
        update("DELETE FROM refund_requests WHERE order_id IN (" + clones + ")");
        update("DELETE FROM order_lines WHERE order_id IN (" + clones + ")");
        update("DELETE FROM orders WHERE request_fingerprint = " + ORDER_CLONE_TAG);
    }

    /** {@code count} synthetic delivery people, each with one Ready Order (a clone of the Ready template). */
    record BulkPeople(String prefix, List<String> usernames) {}

    /**
     * {@code count} (at most 999) delivery people with one Ready Order each, by SQL: users with the DELIVERY_PERSON
     * role and clones of the Ready template assigned to them. {@link #deleteBulkPeople} deletes exactly them.
     */
    BulkPeople bulkDeliveryPeople(int count) throws Exception {
        assertThat(count).isBetween(1, 999);
        var t = templates();
        String prefix = "bp" + Long.toHexString(ThreadLocalRandom.current().nextLong(0x1000000L, 0xFFFFFFFFL));
        String mobile = "018" + String.format(java.util.Locale.ROOT, "%05d", ThreadLocalRandom.current().nextInt(100_000));
        String hash = api.database().single("SELECT password_hash FROM users WHERE id = ?::uuid", String.class,
                assignee.id().toString());
        assertThat(update("WITH made AS (INSERT INTO users (id, username, mobile, email, password_hash, "
                + "created_at) SELECT gen_random_uuid(), ? || '-' || lpad(n::text, 3, '0'), ? || lpad(n::text, 3, '0'), "
                + "NULL, ?, now() FROM generate_series(1, ?) n RETURNING id) "
                + "INSERT INTO user_roles (user_id, role) SELECT id, 'DELIVERY_PERSON' FROM made", prefix, mobile, hash,
                count)).isEqualTo(count);
        long from = CLONE_BASE + cloned + 1;
        cloned += count;
        assertThat(update("WITH ids AS (SELECT row_number() OVER (ORDER BY u.username) + ? AS g, "
                + "gen_random_uuid() AS id, u.id AS person FROM users u WHERE u.username LIKE ? || '-%') "
                + "INSERT INTO orders SELECT r.* FROM orders o CROSS JOIN ids CROSS JOIN LATERAL jsonb_populate_record(o, " + clonedOrder(PERSON_CLONE_TAG, "ids.g",
                ", 'delivery_person_user_id', ids.person") + ") r WHERE o.id = ?::uuid", from - 1,
                prefix, t.ready())).isEqualTo(count);
        var usernames = query("SELECT username FROM users WHERE username LIKE ? || '-%' ORDER BY username",
                row -> row.getString(1), prefix);
        return new BulkPeople(prefix, usernames);
    }

    /** Deletes the people and Ready Orders {@link #bulkDeliveryPeople} made. */
    void deleteBulkPeople(BulkPeople people) throws SQLException {
        update("DELETE FROM orders WHERE request_fingerprint = " + PERSON_CLONE_TAG);
        // user_roles rows go with their users (fk_user_roles_user ON DELETE CASCADE): deleting them first, in a
        // transaction of their own, would leave Users without a role and trip the deferred user_role_required check.
        update("DELETE FROM users WHERE username LIKE ? || '-%'", people.prefix());
    }
}
