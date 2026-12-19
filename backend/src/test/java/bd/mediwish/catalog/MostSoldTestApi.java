package bd.mediwish.catalog;

import bd.mediwish.order.MostSoldJob;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;

import java.io.IOException;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 shared IT helper (e2e plan sections 3 and 5): the fixed instants, the contract checkers for both reads, the
 * run driver ({@link #runAt}, {@link #runIfDueRaw}), the stored ranking and run row as SQL readers, a statement
 * counter around one run and the Order builders for custom Products and quantities. Everything goes through the real
 * HTTP API, the real {@code MostSoldJob} bean and real PostgreSQL. The pure parts (the instants, the checkers, the
 * {@link Tally} oracle) are unit-tested by {@code MostSoldTestApiTest}.
 *
 * <p>A run is defined by a distinct {@code asOf}: the run row stores {@code asOf} as {@code computed_at}, so a rerun at
 * the same instant would change nothing. One instance belongs to one IT class and keeps the instants it has used;
 * {@link #runAt} refuses a repeat, {@link #runIfDueRaw} records but never refuses one. Every fixture time lies in the
 * real past (the collection API refuses a later {@code collectedAt}); only run instants may lie later.
 */
final class MostSoldTestApi {
    static final String PUBLIC_ROUTE = "/api/most-sold-products";
    static final String STAFF_ROUTE = "/api/staff/most-sold";
    /** The run instant: 03:30 Dhaka on D, a week before the plan date, so every fixture can be in the real past. */
    static final Instant T0 = Instant.parse("2026-12-12T21:30:00Z");
    /** The Dhaka business date of {@link #T0}. */
    static final LocalDate D = LocalDate.of(2026, 12, 13);
    /** {@code D - 30 days 00:00} Dhaka. */
    static final Instant W_START = Instant.parse("2026-11-12T18:00:00Z");
    /** {@code D 00:00} Dhaka, exclusive. */
    static final Instant W_END = Instant.parse("2026-12-12T18:00:00Z");
    /** The default {@code app.most-sold.run-at}. */
    static final LocalTime RUN_AT = LocalTime.of(3, 0);
    /** N: both reads cut at ten. */
    static final int SIZE = 10;
    static final List<String> PUBLIC_KEYS = List.of("items");
    static final List<String> CARD_KEYS = List.of("id", "name", "genericName", "saleUnit", "image", "price");
    static final List<String> IMAGE_KEYS = List.of("url", "altText", "width", "height");
    static final List<String> PRICE_KEYS = List.of("sellingPrice", "mrp", "price", "saving", "discount");
    /** C2 order. */
    static final List<String> STAFF_KEYS = List.of("calculatedAt", "windowStart", "windowEnd", "items");
    static final List<String> STAFF_ITEM_KEYS = List.of("productId", "name", "saleUnit", "units");

    private final ReportTestApi.Stack stack;
    private final DiscountTestApi api;
    private final ReportTestApi reports;
    private final CatalogTestApi.Actor staff;
    private final DispatchTestApi.Person assignee;
    private final Set<Instant> used = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Set<String> flagged = new HashSet<>();
    private UUID shelf;

    MostSoldTestApi(ReportTestApi.Stack stack) {
        this.stack = stack;
        this.api = stack.api();
        this.reports = stack.reports();
        this.staff = stack.moderator();
        this.assignee = stack.assignee();
    }

    // ---- Pure parts ----

    /** T0 plus {@code k} minutes: the same Dhaka date, after {@code run-at}. */
    static Instant at(int k) { return T0.plus(k, ChronoUnit.MINUTES); }

    /** Fails loudly when the machine clock is set so far back that a fixture time is no longer in the past. */
    static void assertClockPin() {
        assertThat(T0.plus(Duration.ofHours(2))).as("T0 + 2 h must be earlier than the real clock")
                .isBefore(Instant.now());
    }

    static LocalDate dhakaDate(Instant instant) { return ReportTestApi.dhakaDate(instant); }

    static Instant windowStart(LocalDate businessDate) { return ReportTestApi.midnight(businessDate.minusDays(30)); }

    static Instant windowEnd(LocalDate businessDate) { return ReportTestApi.midnight(businessDate); }

    /** One Product line of an Order: the Product id and the ordered quantity. */
    record Item(String product, int quantity) {}

    static Item item(String product, int quantity) { return new Item(product, quantity); }

    /** The hand-computed oracle: units per Product key, ranked by units descending, then key ascending. */
    static final class Tally {
        private final Map<String, Long> units = new LinkedHashMap<>();

        Tally add(String product, long quantity) {
            units.merge(product, quantity, Long::sum);
            return this;
        }

        long units(String product) { return units.getOrDefault(product, 0L); }

        /** Products with a positive total, ranked. */
        List<Map.Entry<String, Long>> ranked() {
            return units.entrySet().stream().filter(e -> e.getValue() > 0)
                    .sorted(Map.Entry.<String, Long>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                    .map(e -> Map.entry(e.getKey(), e.getValue())).toList();
        }

        List<String> top(int limit) { return ranked().stream().limit(limit).map(Map.Entry::getKey).toList(); }
    }

    /** The run row; every field null while never calculated. */
    record Run(LocalDate businessDate, Instant windowStart, Instant windowEnd, Instant computedAt) {
        boolean calculated() { return businessDate != null; }

        /** The run row a run at {@code asOf} must leave. */
        static Run of(Instant asOf) {
            var date = dhakaDate(asOf);
            return new Run(date, MostSoldTestApi.windowStart(date), MostSoldTestApi.windowEnd(date),
                    asOf.truncatedTo(ChronoUnit.MICROS));
        }
    }

    /** One run attempt and the prepared statements it ran. */
    record CountedRun(boolean ran, long statements) {}

    /**
     * The public contract (C1): exactly {@code items}, at most ten cards, each with exactly the card keys, the image
     * null or with its keys and the price with its keys. Returns the cards.
     */
    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> expectPublic(Map<String, Object> body) {
        assertThat(body.keySet()).containsExactlyElementsOf(PUBLIC_KEYS);
        var items = (List<Map<String, Object>>) body.get("items");
        assertThat(items).hasSizeLessThanOrEqualTo(SIZE);
        var ids = new HashSet<Object>();
        for (var card : items) {
            assertThat(card.keySet()).containsExactlyInAnyOrderElementsOf(CARD_KEYS);
            assertThat(ids.add(card.get("id"))).as("a Product is listed once").isTrue();
            if (card.get("image") != null) {
                assertThat(((Map<String, Object>) card.get("image")).keySet())
                        .containsExactlyInAnyOrderElementsOf(IMAGE_KEYS);
            }
            assertThat(((Map<String, Object>) card.get("price")).keySet()).containsExactlyInAnyOrderElementsOf(PRICE_KEYS);
        }
        return items;
    }

    /**
     * The staff contract (C2): the keys in order, the three fields all null (never calculated, no items) or all set
     * ({@code calculatedAt} an instant, {@code windowStart} and {@code windowEnd} the inclusive Dhaka dates {@code D-30}
     * and {@code D-1}, so {@code windowEnd == windowStart + 29 days}), at most ten items with the item keys in order,
     * positive integer units that never increase. Returns the items.
     */
    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> expectStaff(Map<String, Object> body) {
        assertThat(body.keySet()).containsExactlyElementsOf(STAFF_KEYS);
        var items = (List<Map<String, Object>>) body.get("items");
        boolean calculated = body.get("calculatedAt") != null;
        assertThat(body.get("windowStart") != null).as("window start set with calculatedAt").isEqualTo(calculated);
        assertThat(body.get("windowEnd") != null).as("window end set with calculatedAt").isEqualTo(calculated);
        if (calculated) {
            var start = LocalDate.parse((String) body.get("windowStart"));
            var end = LocalDate.parse((String) body.get("windowEnd"));
            assertThat(end).as("inclusive window dates D-1 and D-30").isEqualTo(start.plusDays(29));
            instant(body.get("calculatedAt"));
        } else assertThat(items).isEmpty();
        assertThat(items).hasSizeLessThanOrEqualTo(SIZE);
        long previous = Long.MAX_VALUE;
        for (var entry : items) {
            assertThat(entry.keySet()).containsExactlyElementsOf(STAFF_ITEM_KEYS);
            assertThat(entry.get("units")).isInstanceOf(Integer.class);
            long units = ((Number) entry.get("units")).longValue();
            assertThat(units).isPositive().isLessThanOrEqualTo(previous);
            previous = units;
        }
        return items;
    }

    private static Instant instant(Object value) { return OffsetDateTime.parse((String) value).toInstant(); }

    // ---- Run driver ----

    private MostSoldJob job() { return api.application().bean(MostSoldJob.class); }

    /**
     * Sets {@code business_date} to the day before {@code asOf}'s Dhaka date when the run row is set (nothing on a
     * never-calculated all-null row, which is already due), then calls {@code runIfDue(asOf)} on the real bean and
     * asserts it ran and left {@code Run.of(asOf)}. Refuses an {@code asOf} already used in this class, and one before
     * {@code run-at}.
     */
    void runAt(Instant asOf) throws Exception {
        assertThat(asOf.atZone(ReportTestApi.DHAKA).toLocalTime()).as("asOf is at or after run-at")
                .isAfterOrEqualTo(RUN_AT);
        assertThat(used.add(asOf)).as("each run needs its own asOf (%s already used)", asOf).isTrue();
        resetDateBefore(asOf);
        assertThat(job().runIfDue(asOf)).as("the run at %s", asOf).isTrue();
        assertThat(runRow()).isEqualTo(Run.of(asOf));
    }

    /** {@link #runAt} that also counts the prepared statements of the run (Hibernate statistics). */
    CountedRun countedRunAt(Instant asOf) throws Exception {
        assertThat(used.add(asOf)).as("each run needs its own asOf (%s already used)", asOf).isTrue();
        resetDateBefore(asOf);
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        boolean ran = job().runIfDue(asOf);
        return new CountedRun(ran, statistics.getPrepareStatementCount());
    }

    /**
     * {@code runIfDue(asOf)} with no date reset and no assertion; records {@code asOf} in the class's set but never
     * refuses a repeat (the concurrency and schedule cases call it twice with one instant on purpose).
     */
    boolean runIfDueRaw(Instant asOf) {
        used.add(asOf);
        return job().runIfDue(asOf);
    }

    /** Sets the stored date to the day before {@code asOf}'s Dhaka date; a never-calculated row stays untouched. */
    void resetDateBefore(Instant asOf) throws SQLException {
        api.database().update("UPDATE most_sold_runs SET business_date = ?::date WHERE id = 1 "
                + "AND business_date IS NOT NULL", dhakaDate(asOf).minusDays(1).toString());
    }

    /** For the real-clock rows: the stored date set to the real Dhaka date minus one day, unconditionally. */
    void undoDateForRealClock() throws SQLException {
        api.database().update("UPDATE most_sold_runs SET business_date = ?::date WHERE id = 1 "
                + "AND business_date IS NOT NULL", dhakaDate(Instant.now()).minusDays(1).toString());
    }

    Run runRow() throws SQLException {
        return api.database().query("SELECT business_date, window_start, window_end, computed_at FROM most_sold_runs "
                + "WHERE id = 1", row -> new Run(row.getObject(1, LocalDate.class), asInstant(row.getObject(2, OffsetDateTime.class)),
                asInstant(row.getObject(3, OffsetDateTime.class)), asInstant(row.getObject(4, OffsetDateTime.class)))).getFirst();
    }

    private static Instant asInstant(OffsetDateTime value) { return value == null ? null : value.toInstant(); }

    /** Every stored row as product id to units, in rank order ({@code units DESC, product_id ASC}); not cut at ten. */
    Map<String, Long> ranking() throws SQLException {
        var rows = api.database().query("SELECT product_id::text, units FROM most_sold_products "
                + "ORDER BY units DESC, product_id", row -> Map.entry(row.getString(1), row.getLong(2)));
        var ranked = new LinkedHashMap<String, Long>();
        rows.forEach(entry -> ranked.put(entry.getKey(), entry.getValue()));
        return ranked;
    }

    /** The stored units of one Product; 0 when it has no row. */
    long stored(String product) throws SQLException { return ranking().getOrDefault(product, 0L); }

    // ---- Reads ----

    /** The public read as {@code actor} (null = anonymous): asserts {@code 200}, the headers and the contract. */
    List<Map<String, Object>> publicRead(CatalogTestApi.Actor actor) throws Exception {
        var response = api.send("GET", PUBLIC_ROUTE, actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return expectPublic(json(response));
    }

    List<Map<String, Object>> publicRead() throws Exception { return publicRead(null); }

    /** The staff read as {@code actor}: asserts {@code 200}, {@code no-store}, the request id and the contract. */
    Map<String, Object> staffRead(CatalogTestApi.Actor actor) throws Exception {
        var response = api.send("GET", STAFF_ROUTE, actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValueSatisfying(value ->
                assertThat(value).contains("no-store"));
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        var body = json(response);
        expectStaff(body);
        return body;
    }

    Map<String, Object> staffRead() throws Exception { return staffRead(staff); }

    @SuppressWarnings("unchecked")
    List<Map<String, Object>> staffItems() throws Exception { return (List<Map<String, Object>>) staffRead().get("items"); }

    HttpResponse<String> staffResponse(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", STAFF_ROUTE + query, actor, null);
    }

    /** A status and a body written and read on a socket. */
    record Bare(int status, String body) {}

    /**
     * {@code GET} of the staff route with a bare trailing {@code ?}, written to the socket exactly so, because the HTTP
     * client would drop the {@code ?} and send the plain route.
     */
    Bare staffBareQuery(CatalogTestApi.Actor actor) throws IOException {
        URI base = api.application().uri("/");
        try (var socket = new Socket(base.getHost(), base.getPort())) {
            socket.setSoTimeout(10_000);
            String request = "GET " + STAFF_ROUTE + "? HTTP/1.1\r\nHost: " + base.getHost() + ":" + base.getPort()
                    + "\r\nConnection: close\r\nAuthorization: Bearer " + actor.token() + "\r\n\r\n";
            socket.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
            socket.getOutputStream().flush();
            String text = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int split = text.indexOf("\r\n\r\n");
            return new Bare(Integer.parseInt(text.split(" ", 3)[1]), split < 0 ? "" : text.substring(split + 4));
        }
    }

    HttpResponse<String> publicResponse(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", PUBLIC_ROUTE + query, actor, null);
    }

    static List<Object> ids(List<Map<String, Object>> cards) { return cards.stream().map(card -> card.get("id")).toList(); }

    static List<Object> productIds(List<Map<String, Object>> items) {
        return items.stream().map(entry -> entry.get("productId")).toList();
    }

    /** The staff units by position. */
    static List<Long> units(List<Map<String, Object>> items) {
        return items.stream().map(entry -> ((Number) entry.get("units")).longValue()).toList();
    }

    /** C4: the public list is the staff list element by element (same Products, same order, same names). */
    void assertParity() throws Exception {
        var cards = publicRead();
        var items = staffItems();
        assertThat(ids(cards)).as("public and staff list the same Products in the same order")
                .isEqualTo(productIds(items));
        for (int i = 0; i < cards.size(); i++) assertThat(cards.get(i).get("name")).isEqualTo(items.get(i).get("name"));
        for (int i = 0; i < cards.size(); i++) {
            assertThat(cards.get(i).get("saleUnit")).isEqualTo(items.get(i).get("saleUnit"));
        }
    }

    // ---- Products ----

    private UUID shelf() throws Exception {
        if (shelf == null) {
            shelf = DiscountTestApi.id(PublicCatalogIT.category(api, stack.admin(), "Most Sold shelf " + PublicCatalogIT.token()));
        }
        return shelf;
    }

    /**
     * A new active Product priced {@code price} in {@code saleUnit}; a validation-required (flagged) MEDICINE when
     * {@code flaggedProduct}, else EQUIPMENT. Returns its staff view.
     */
    Map<String, Object> product(String saleUnit, String price, boolean flaggedProduct) throws Exception {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("name", "Most Sold " + PublicCatalogIT.token());
        fields.put("saleUnit", saleUnit);
        if (flaggedProduct) fields.put("requireValidation", true);
        var view = PublicCatalogIT.listed(api, stack.admin(), flaggedProduct ? "MEDICINE" : "EQUIPMENT", shelf(), fields, price);
        if (flaggedProduct) flagged.add((String) view.get("id"));
        return view;
    }

    /** A plain active Product; returns its id. */
    String plain(String saleUnit, String price) throws Exception { return (String) product(saleUnit, price, false).get("id"); }

    /** A plain active Product in a default Sale Unit. */
    String plain() throws Exception { return plain("Strip of 10", "31.00"); }

    String flaggedProduct(String saleUnit, String price) throws Exception {
        return (String) product(saleUnit, price, true).get("id");
    }

    /** Uploads a small PNG with alt text, so the Product's card carries an image object (the others carry null). */
    void image(String product) throws Exception {
        PublicCatalogIT.image(api, stack.admin(), product, ProductImageTestApi.png(3, 2), "Most Sold pack " + product);
    }

    String name(String product) throws Exception { return (String) api.get(stack.admin(), product).get("name"); }

    void deactivate(String product) throws Exception {
        api.edit(stack.admin(), api.get(stack.admin(), product), Map.of("active", false));
    }

    void reactivate(String product) throws Exception {
        api.edit(stack.admin(), api.get(stack.admin(), product), Map.of("active", true));
    }

    // ---- Orders: the commands, one step at a time ----

    private static List<Map<String, Object>> lines(Item... items) {
        var lines = new ArrayList<Map<String, Object>>();
        for (var item : items) lines.add(PublicCartQuoteIT.line(item.product(), item.quantity()));
        return lines;
    }

    private boolean needsReview(Item... items) {
        for (var item : items) if (flagged.contains(item.product())) return true;
        return false;
    }

    /** A placed Order of the items (a guest Order when {@code customer} is null). */
    @SuppressWarnings("unchecked")
    ManualReviewTestApi.Placed place(CatalogTestApi.Actor customer, Item... items) throws Exception {
        return stack.review().place(customer, lines(items).toArray(new Map[0]));
    }

    /** Approves a flagged review when one of the items needs it, then confirms. */
    ManualReviewTestApi.Placed confirmed(CatalogTestApi.Actor customer, Item... items) throws Exception {
        var order = place(customer, items);
        if (needsReview(items)) {
            assertThat(stack.review().approve(staff, order.id(), stack.review().version(order.id())).statusCode())
                    .as("approve").isEqualTo(200);
        }
        confirm(order);
        return order;
    }

    void confirm(ManualReviewTestApi.Placed order) throws Exception {
        assertThat(stack.checkout().staffConfirm(staff, order.id(), Map.of("version", stack.review().version(order.id())))
                .statusCode()).as("confirm").isEqualTo(200);
    }

    /** Confirmed, ready and picked up: Out for delivery. */
    ManualReviewTestApi.Placed out(CatalogTestApi.Actor customer, Item... items) throws Exception {
        var order = confirmed(customer, items);
        stack.dispatch().markReady(order, staff, assignee);
        stack.dispatch().pickedUp(assignee, order.id());
        return order;
    }

    /** The assignee delivers an Out Order; asserts {@code 200}. */
    void deliver(ManualReviewTestApi.Placed order) throws Exception {
        assertThat(stack.outcomes().delivered(assignee.session(), order.id(), stack.review().version(order.id()))
                .statusCode()).as("delivered").isEqualTo(200);
    }

    /** Confirmed through Delivered (collection not recorded; times as the commands ran). */
    ManualReviewTestApi.Placed delivered(CatalogTestApi.Actor customer, Item... items) throws Exception {
        var order = out(customer, items);
        deliver(order);
        return order;
    }

    /** Places the Order at {@code placed} (moving its history) and its Delivered change to {@code deliveredAt}. */
    void moveTo(ManualReviewTestApi.Placed order, Instant placed, Instant deliveredAt) throws SQLException {
        reports.shiftOrderTo(order.id(), placed);
        if (deliveredAt != null) reports.moveDeliveredTo(order.id(), deliveredAt);
    }

    /** Moves only the Delivered change to {@code deliveredAt}; the placed time and the history stay as they are. */
    void moveDelivered(ManualReviewTestApi.Placed order, Instant deliveredAt) throws SQLException {
        reports.moveDeliveredTo(order.id(), deliveredAt);
    }

    /** Collects the payable amount at {@code collectedAt} (real past). */
    void collect(ManualReviewTestApi.Placed order, Instant collectedAt) throws Exception {
        reports.collect(order, null, collectedAt);
    }

    /** Delivered, placed at {@code placed}, Delivered at placed + 1 h, not collected. */
    ManualReviewTestApi.Placed unpaid(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = delivered(customer, items);
        moveTo(order, placed, placed.plus(1, ChronoUnit.HOURS));
        return order;
    }

    /** Delivered and collected by the section 3 defaults: Delivered placed + 1 h, collected placed + 2 h. */
    ManualReviewTestApi.Placed paid(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = unpaid(customer, placed, items);
        collect(order, placed.plus(2, ChronoUnit.HOURS));
        return order;
    }

    /** As {@link #paid} with chosen Delivered and collection instants (all in the real past, collected not before pickup). */
    ManualReviewTestApi.Placed paid(CatalogTestApi.Actor customer, Instant placed, Instant deliveredAt, Instant collectedAt,
                                    Item... items) throws Exception {
        var order = delivered(customer, items);
        moveTo(order, placed, deliveredAt);
        collect(order, collectedAt);
        return order;
    }

    /** Placed at {@code placed} and left in its first status. */
    ManualReviewTestApi.Placed placedAt(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = place(customer, items);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Placed at {@code placed}, confirmed and cancelled by staff (Ticket 38). */
    ManualReviewTestApi.Placed cancelled(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = confirmed(customer, items);
        stack.cancels().staffCancelled(staff, order.id());
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** A flagged Order rejected at review (status Cancelled, Ticket 37) and placed at {@code placed}. */
    ManualReviewTestApi.Placed reviewRejected(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        assertThat(needsReview(items)).as("a review rejection needs a flagged Product").isTrue();
        var order = place(customer, items);
        assertThat(stack.review().reject(staff, order.id(), stack.review().version(order.id()), "Synthetic rejection reason.")
                .statusCode()).as("reject").isEqualTo(200);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Out for delivery, placed at {@code placed}. */
    ManualReviewTestApi.Placed outAt(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = out(customer, items);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Out, a failed attempt recorded, placed at {@code placed}. */
    ManualReviewTestApi.Placed failedAt(CatalogTestApi.Actor customer, Instant placed, Item... items) throws Exception {
        var order = out(customer, items);
        stack.outcomes().markFailed(assignee, order.id(), DeliveryOutcomeTestApi.NOTE);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Out, then recorded Returned: after a failed attempt ({@code afterRequest} false) or after a Cancellation Request. */
    ManualReviewTestApi.Placed returnedAt(CatalogTestApi.Actor customer, Instant placed, boolean afterRequest, Item... items)
            throws Exception {
        var order = out(customer, items);
        if (afterRequest) {
            stack.requests().requestedOrder(staff, order, CancellationRequestTestApi.CUSTOMER_REQUEST);
        } else stack.outcomes().markFailed(assignee, order.id(), DeliveryOutcomeTestApi.NOTE);
        assertThat(stack.outcomes().returned(staff, order.id(), stack.review().version(order.id())).statusCode())
                .as("returned").isEqualTo(200);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Out with an open Cancellation Request (Ticket 43), placed at {@code placed}. */
    ManualReviewTestApi.Placed outWithRequestAt(CatalogTestApi.Actor customer, Instant placed, Item... items)
            throws Exception {
        var order = out(customer, items);
        stack.requests().requestedOrder(staff, order, CancellationRequestTestApi.CUSTOMER_REQUEST);
        reports.shiftOrderTo(order.id(), placed);
        return order;
    }

    /** Sets the current quantity of one Product's line (Ticket 39; Confirmed Orders only); 0 removes it. */
    void revise(ManualReviewTestApi.Placed order, String product, int quantity) throws Exception {
        stack.revisions().revised(staff, order.id(), to(stack.revisions().lineOf(order.id(), product), quantity));
    }

    /** A confirmed Order whose first item was revised to {@code revisedTo} before dispatch, then Delivered and paid. */
    ManualReviewTestApi.Placed revisedPaid(CatalogTestApi.Actor customer, Instant placed, Item revised, int revisedTo,
                                           Item... others) throws Exception {
        var all = new ArrayList<Item>();
        all.add(revised);
        all.addAll(List.of(others));
        var order = confirmed(customer, all.toArray(new Item[0]));
        revise(order, revised.product(), revisedTo);
        stack.dispatch().markReady(order, staff, assignee);
        stack.dispatch().pickedUp(assignee, order.id());
        deliver(order);
        moveTo(order, placed, placed.plus(1, ChronoUnit.HOURS));
        collect(order, placed.plus(2, ChronoUnit.HOURS));
        return order;
    }

    /** Voids the active collection at the current version; asserts {@code 200}. */
    void voidCollection(ManualReviewTestApi.Placed order) throws Exception {
        stack.refunds().voided(staff, order.id());
    }

    /** One Refund of {@code amount} dated {@code on}: request, approval, record (the Order must be collected). */
    void refund(ManualReviewTestApi.Placed order, String amount, LocalDate on) throws Exception {
        reports.refund(order, amount, on);
    }

    // ---- Counts and cleanup ----

    long count(String sql, Object... parameters) throws SQLException {
        return api.database().single(sql, Long.class, parameters);
    }

    /** Ordering used by the checkers, exposed for the tests that sort expected rows. */
    static final Comparator<Map.Entry<String, Long>> RANK = Map.Entry.<String, Long>comparingByValue().reversed()
            .thenComparing(Map.Entry.comparingByKey());
}
