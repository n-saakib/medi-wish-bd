package bd.mediwish.catalog;

import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.CsvRecord;
import de.siegmar.fastcsv.reader.FieldMismatchStrategy;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.net.URLEncoder;
import java.net.http.HttpHeaders;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT helper (implementation plan W6; Ticket 51 adds {@link #export}, {@link #parseCsv} and the CSV checks): the
 * Reports summary route, its exact C3 body check, an independent SQL
 * oracle, the fixtures that put an Order's placement, Delivered time, collection and Refund on chosen Asia/Dhaka days,
 * the read-only table fingerprint and the whole-request statement count. Everything goes through the real HTTP API and
 * real PostgreSQL; no production type is used, only the test-only {@link MovableReportCalendar}.
 *
 * <p>Fixture rule (plan, Mon to Fri weeks): week {@code k} starts on the Monday {@link #week}; an Order is placed
 * Monday, collected Tuesday, refunded Friday, with Wednesday as a processing day and the run day (today) holding none
 * of it. Each fixture row uses its own week, so the oracle and the route can be compared for any range without one
 * row seeing another's money. The report calendar is pinned far in the future ({@link #FUTURE}) so a past week is never
 * refused as a future date; a case that tests the future rule sets its own date.
 */
final class ReportTestApi {
    static final String ROUTE = "/api/staff/reports/summary";
    /** Ticket 51: the CSV export of the same summary (same query, same authority). */
    static final String EXPORT_ROUTE = ROUTE + "/export";
    static final ZoneId DHAKA = RefundTestApi.DHAKA;
    /** C3: the keys of the {@code 200} body, in order. */
    static final List<String> KEYS = List.of("period", "from", "to", "timezone", "asOf", "ordersPlaced",
            "originalOrderValue", "collected", "refunded", "netCollections");
    /** The Monday of week 0: a past Monday, so fixtures never need a future instant (collections are bounded by now). */
    static final LocalDate WEEK_ZERO = LocalDate.of(2026, 1, 5);
    static final int WEEKS = 49;
    /** The pinned report date unless a case sets another: after every fixture week. */
    static final LocalDate FUTURE = LocalDate.of(2030, 1, 1);
    /** The payable total of a fixture Order, as the log fixture (a distinctive amount of three integer digits). */
    static final String P = RefundTestApi.LOG_TOTAL;
    private static final Pattern MONEY = Pattern.compile("-?[0-9]+\\.[0-9]{2}");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern AS_OF = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.([0-9]{3}|[0-9]{6}|[0-9]{9}))?Z");
    private static final List<String> PRESETS = List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS");
    /** Tables a read may legitimately change: sessions' last use, refresh rotation and the background workers' rows. */
    private static final List<String> VOLATILE = List.of("user_sessions", "user_session_refresh_tokens", "outbox_events",
            "notification_deliveries");

    /**
     * Clones the oldest Order once for each number from the first to the last parameter, with Tracking Number
     * {@code MW-} and the number as eight hex digits; placed from the third parameter, the fifth (an interval) apart.
     */
    private static final String CLONE_ORDERS = "INSERT INTO orders SELECT r.* FROM orders o "
            + "CROSS JOIN generate_series(?, ?) g CROSS JOIN LATERAL jsonb_populate_record(o, jsonb_build_object("
            + "'id', gen_random_uuid(), 'tracking_number', "
            + "'MW-' || upper(overlay(lpad(to_hex(g), 8, '0') PLACING '-' FROM 5 FOR 0)), "
            + "'placement_id', gen_random_uuid(), 'placed_at', ?::timestamptz + (g - ?) * ?::interval)) r "
            + "WHERE o.id = (SELECT id FROM orders ORDER BY placed_at, id LIMIT 1)";

    private final DiscountTestApi api;
    private final RefundTestApi refunds;
    private final CodCollectionTestApi collections;
    private final CancellationTestApi cancels;
    private final DeliveryOutcomeTestApi outcomes;
    private final DispatchTestApi dispatch;
    private final ManualReviewTestApi review;
    private final OrderRevisionTestApi revisions;
    private final CancellationRequestTestApi requests;
    private final CatalogTestApi.Actor staff;
    private final DispatchTestApi.Person assignee;
    private LocalDate pinned = FUTURE;
    /** The number of Orders cloned so far: each clone's Tracking Number is its number. */
    private int cloned;

    /**
     * {@code staff} records collections, Refunds, revisions, cancellations and returns; {@code assignee} delivers every
     * fixture Order. Build the whole chain with {@link #stack}.
     */
    ReportTestApi(DiscountTestApi api, RefundTestApi refunds, CancellationTestApi cancels, OrderRevisionTestApi revisions,
                  CancellationRequestTestApi requests, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee) {
        this.api = api;
        this.refunds = refunds;
        this.collections = refunds.collections();
        this.cancels = cancels;
        this.outcomes = cancels.outcomes();
        this.dispatch = outcomes.dispatch();
        this.review = dispatch.review();
        this.revisions = revisions;
        this.requests = requests;
        this.staff = staff;
        this.assignee = assignee;
        today(FUTURE);
    }

    /** The whole helper chain the Ticket 50 ITs share, built on one started application. */
    record Stack(DiscountTestApi api, CheckoutApi checkout, NotificationTestApi notifications, ManualReviewTestApi review,
                 DispatchTestApi dispatch, DeliveryOutcomeTestApi outcomes, CodCollectionTestApi collections,
                 RefundTestApi refunds, CancellationTestApi cancels, OrderRevisionTestApi revisions,
                 CancellationRequestTestApi requests, CatalogTestApi.Actor moderator, CatalogTestApi.Actor admin,
                 DispatchTestApi.Person assignee, ReportTestApi reports) {}

    /** Builds the chain over {@code api}, which must have been started with {@link MovableReportCalendar}. */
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
        var reports = new ReportTestApi(api, refunds, cancels, revisions, requests, moderator, assignee);
        return new Stack(api, checkout, notifications, review, dispatch, outcomes, collections, refunds, cancels,
                revisions, requests, moderator, admin, assignee, reports);
    }

    DiscountTestApi api() { return api; }

    // ---- The report date source ----

    /** Pins the report calendar's Dhaka date. */
    void today(LocalDate date) {
        pinned = date;
        api.application().bean(MovableReportCalendar.Calendar.class).set(date);
    }

    /** Returns the calendar to the real Dhaka date. */
    void realToday() {
        pinned = null;
        api.application().bean(MovableReportCalendar.Calendar.class).set(null);
    }

    /** Restarts the application and pins the same date again: a restart recreates the calendar bean. */
    void restart() {
        api.restart(DiscountTestApi.TODAY);
        api.application().bean(MovableReportCalendar.Calendar.class).set(pinned);
    }

    // ---- Dates and instants ----

    /** The Monday of week {@code k} (0 to 48): a week wholly before this test was written, so wholly past. */
    static LocalDate week(int k) {
        assertThat(k).as("fixture week").isBetween(0, WEEKS - 1);
        return WEEK_ZERO.plusDays(7L * k);
    }

    /** The instant of {@code hour:minute} Asia/Dhaka on {@code day}. */
    static Instant dhaka(LocalDate day, int hour, int minute) {
        return day.atTime(hour, minute).atZone(DHAKA).toInstant();
    }

    /** The first instant of the Dhaka day (18:00 UTC the day before). */
    static Instant midnight(LocalDate day) { return day.atStartOfDay(DHAKA).toInstant(); }

    static LocalDate dhakaDate(Instant instant) { return instant.atZone(DHAKA).toLocalDate(); }

    // ---- The route ----

    static String period(String name) { return "?period=" + name; }

    static String range(LocalDate from, LocalDate to) { return "?from=" + from + "&to=" + to; }

    /** A query string of the given pairs, each value URL-encoded; the query's own order is kept. */
    static String query(String... pairs) {
        assertThat(pairs.length % 2).as("key and value pairs").isZero();
        var query = new StringBuilder();
        for (int i = 0; i < pairs.length; i += 2) {
            query.append(i == 0 ? '?' : '&').append(URLEncoder.encode(pairs[i], StandardCharsets.UTF_8)).append('=')
                    .append(URLEncoder.encode(pairs[i + 1], StandardCharsets.UTF_8));
        }
        return query.toString();
    }

    /** Ticket 51 C3: the header row of the export, in order: the summary's keys with {@code generatedAt} and {@code dataAsOf}. */
    static final List<String> CSV_KEYS = List.of("period", "from", "to", "timezone", "generatedAt", "dataAsOf",
            "ordersPlaced", "originalOrderValue", "collected", "refunded", "netCollections");
    private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
    private static final Pattern CSV_TYPE = Pattern.compile("text/csv; ?charset=UTF-8", Pattern.CASE_INSENSITIVE);
    private static final Pattern CSV_DISPOSITION = Pattern.compile(
            "attachment; filename=\"medi-wish-report-([0-9]{8})-([0-9]{8})\\.csv\"");
    private static final Pattern CSV_TIME = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\+06:00");
    private static final Pattern CSV_COUNT = Pattern.compile("0|[1-9][0-9]*");
    private static final Pattern CSV_MONEY = Pattern.compile("(0|[1-9][0-9]{0,10})\\.[0-9]{2}");
    private static final Pattern CSV_NET = Pattern.compile("-?(0|[1-9][0-9]{0,10})\\.[0-9]{2}");
    private static final DateTimeFormatter FILE_DATE = DateTimeFormatter.BASIC_ISO_DATE;

    /** The raw {@code GET}; {@code query} is appended as given ({@code ?period=TODAY}); no Bearer when {@code actor} is null. */
    HttpResponse<String> read(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.send("GET", ROUTE + query, actor, null);
    }

    /** An accepted read: {@code 200}, the exact C3 body. */
    Report report(CatalogTestApi.Actor actor, String query) throws Exception {
        var response = read(actor, query);
        assertThat(response.statusCode()).as("read " + query).isEqualTo(200);
        return expectReport(response);
    }

    Report report(CatalogTestApi.Actor actor, LocalDate from, LocalDate to) throws Exception {
        return report(actor, range(from, to));
    }

    /** The accepted read of Monday to Sunday of week {@code k}. */
    Report weekReport(CatalogTestApi.Actor actor, int k) throws Exception {
        return report(actor, week(k), week(k).plusDays(6));
    }

    /** One decoded {@code 200} body (C3). {@code asOf} stays text: it is compared only for its form. */
    record Report(String period, LocalDate from, LocalDate to, String asOf, int ordersPlaced, BigDecimal originalOrderValue,
                  BigDecimal collected, BigDecimal refunded, BigDecimal netCollections) {
        /** The figures as the oracle states them. */
        Figures figures() { return new Figures(ordersPlaced, originalOrderValue, collected, refunded); }

        /** Equal apart from {@code asOf}. */
        boolean sameAs(Report other) {
            return period.equals(other.period) && from.equals(other.from) && to.equals(other.to)
                    && figures().equals(other.figures());
        }
    }

    /** The four measures, compared by value and scale 2. */
    record Figures(long orders, BigDecimal original, BigDecimal collected, BigDecimal refunded) {
        Figures {
            original = original.setScale(2);
            collected = collected.setScale(2);
            refunded = refunded.setScale(2);
        }

        static Figures of(long orders, String original, String collected, String refunded) {
            return new Figures(orders, new BigDecimal(original), new BigDecimal(collected), new BigDecimal(refunded));
        }

        static Figures none() { return of(0, "0.00", "0.00", "0.00"); }

        BigDecimal net() { return collected.subtract(refunded); }

        Figures plus(Figures other) {
            return new Figures(orders + other.orders, original.add(other.original), collected.add(other.collected),
                    refunded.add(other.refunded));
        }

        Figures minus(Figures other) {
            return new Figures(orders - other.orders, original.subtract(other.original),
                    collected.subtract(other.collected), refunded.subtract(other.refunded));
        }
    }

    /** A {@code 200} response: the C3 body, exact keys in order; checks the headers a client may rely on. */
    static Report expectReport(HttpResponse<String> response) {
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(type ->
                assertThat(type).startsWith("application/json"));
        assertThat(response.headers().allValues("Set-Cookie")).as("no cookie").isEmpty();
        return expectReport(json(response));
    }

    /**
     * C3: exactly the ten keys in order; {@code period} a preset or {@code CUSTOM}; {@code from}/{@code to} real dates
     * with {@code from} not after {@code to}; {@code timezone} {@code Asia/Dhaka}; {@code asOf} a UTC instant with 0, 3,
     * 6 or 9 fraction digits; {@code ordersPlaced} a whole number of at least 0; money plain strings at scale 2, never
     * negative except {@code netCollections}, which equals collected minus refunded.
     */
    static Report expectReport(Map<String, Object> body) {
        assertThat(body.keySet()).containsExactlyElementsOf(KEYS);
        String period = text(body, "period");
        assertThat(period).isIn(PRESETS.get(0), PRESETS.get(1), PRESETS.get(2), "CUSTOM");
        assertThat(text(body, "from")).matches(DATE);
        assertThat(text(body, "to")).matches(DATE);
        LocalDate from = LocalDate.parse(text(body, "from"));
        LocalDate to = LocalDate.parse(text(body, "to"));
        assertThat(from).isBeforeOrEqualTo(to);
        assertThat(text(body, "timezone")).isEqualTo("Asia/Dhaka");
        assertThat(text(body, "asOf")).matches(AS_OF);
        assertThat(body.get("ordersPlaced")).as("ordersPlaced").isInstanceOf(Integer.class);
        int orders = (Integer) body.get("ordersPlaced");
        assertThat(orders).isGreaterThanOrEqualTo(0);
        BigDecimal original = money(body, "originalOrderValue");
        BigDecimal collected = money(body, "collected");
        BigDecimal refunded = money(body, "refunded");
        BigDecimal net = money(body, "netCollections");
        assertThat(original.signum()).as("originalOrderValue").isGreaterThanOrEqualTo(0);
        assertThat(collected.signum()).as("collected").isGreaterThanOrEqualTo(0);
        assertThat(refunded.signum()).as("refunded").isGreaterThanOrEqualTo(0);
        assertThat(net).as("netCollections is collected minus refunded").isEqualByComparingTo(collected.subtract(refunded));
        return new Report(period, from, to, text(body, "asOf"), orders, original, collected, refunded, net);
    }

    private static String text(Map<String, Object> body, String key) {
        assertThat(body.get(key)).as(key).isInstanceOf(String.class);
        return (String) body.get(key);
    }

    private static BigDecimal money(Map<String, Object> body, String key) {
        String value = text(body, key);
        assertThat(value).as(key).matches(MONEY);
        return new BigDecimal(value);
    }

    /** An accepted read of the inclusive days equals {@code expected} and the SQL oracle; the net is derived. */
    Report expect(CatalogTestApi.Actor actor, LocalDate from, LocalDate to, Figures expected) throws Exception {
        var shown = report(actor, from, to);
        assertThat(shown.figures()).as("report %s to %s", from, to).isEqualTo(expected);
        assertThat(shown.netCollections()).as("net %s to %s", from, to).isEqualByComparingTo(expected.net());
        assertThat(figures(from, to)).as("oracle %s to %s", from, to).isEqualTo(expected);
        return shown;
    }

    /** The accepted read equals the independent SQL oracle for the same days. */
    void assertMatchesOracle(CatalogTestApi.Actor actor, LocalDate from, LocalDate to) throws Exception {
        var shown = report(actor, from, to);
        assertThat(shown.period()).isEqualTo("CUSTOM");
        assertThat(shown.from()).isEqualTo(from);
        assertThat(shown.to()).isEqualTo(to);
        assertThat(shown.figures()).as("report %s to %s", from, to).isEqualTo(figures(from, to));
    }

    // ---- Ticket 51: the CSV export ----

    /** The raw {@code GET} of the export: status, headers and the unparsed bytes; no Bearer when {@code actor} is null. */
    HttpResponse<byte[]> export(CatalogTestApi.Actor actor, String query) throws Exception {
        return api.catalog().download(actor, EXPORT_ROUTE + query);
    }

    /**
     * The export answered as text, for refusals: no Bearer when {@code actor} is null, and {@code Accept} only when
     * given ({@code text/csv} proves an error is JSON for a caller that asks for a file).
     */
    HttpResponse<String> exportText(CatalogTestApi.Actor actor, String query, String accept) throws Exception {
        var headers = new HashMap<String, String>();
        if (actor != null) headers.put("Authorization", "Bearer " + actor.token());
        if (accept != null) headers.put("Accept", accept);
        return api.application().send("GET", EXPORT_ROUTE + query, headers, null);
    }

    /**
     * One decoded export: the summary figures ({@code asOf} holds the file's {@code dataAsOf} text), the two file times,
     * the file name and the raw row keyed by the header.
     */
    record Exported(Report report, OffsetDateTime generatedAt, OffsetDateTime dataAsOf, String fileName,
                    Map<String, String> row) {
        /** The row without the two times: what two exports of the same data must share. */
        Map<String, String> figuresRow() {
            var copy = new LinkedHashMap<>(row);
            copy.remove("generatedAt");
            copy.remove("dataAsOf");
            return copy;
        }
    }

    /**
     * An accepted export (C3, D11): {@code 200}; {@code text/csv; charset=UTF-8} (matched by regex, Tomcat may drop the
     * space); an attachment named after the file's own {@code from} and {@code to}; {@code Content-Length}, {@code no-store},
     * {@code nosniff}, a request ID and no cookie; under 1 KB; then {@link #parseCsv} and a per-cell check: preset or
     * {@code CUSTOM}, real dates, {@code Asia/Dhaka}, whole-second {@code +06:00} times, a plain count, two-decimal money
     * (a sign only on the net, which equals collected minus refunded).
     */
    static Exported expectCsv(HttpResponse<byte[]> response) {
        return expectCsv(response.statusCode(), response.headers(), response.body());
    }

    /** The same check for a text answer (a body decoded as UTF-8 re-encodes to the same bytes; the name differs: same erasure). */
    static Exported expectCsvText(HttpResponse<String> response) {
        return expectCsv(response.statusCode(), response.headers(), response.body().getBytes(StandardCharsets.UTF_8));
    }

    private static Exported expectCsv(int status, HttpHeaders headers, byte[] bytes) {
        assertThat(status).as("export status").isEqualTo(200);
        assertThat(headers.allValues("Content-Type")).singleElement().asString().matches(CSV_TYPE);
        assertThat(headers.allValues("Content-Length")).containsExactly(Integer.toString(bytes.length));
        assertThat(headers.allValues("Cache-Control")).containsExactly("no-store");
        assertThat(headers.allValues("X-Content-Type-Options")).containsExactly("nosniff");
        assertThat(headers.allValues("X-Request-ID")).singleElement().asString()
                .matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
        assertThat(headers.allValues("Set-Cookie")).as("no cookie").isEmpty();
        assertThat(bytes.length).as("a constant-size body").isLessThan(1024);
        var row = parseCsv(bytes);
        String period = row.get("period");
        assertThat(period).isIn(PRESETS.get(0), PRESETS.get(1), PRESETS.get(2), "CUSTOM");
        assertThat(row.get("from")).matches(DATE);
        assertThat(row.get("to")).matches(DATE);
        LocalDate from = LocalDate.parse(row.get("from"));
        LocalDate to = LocalDate.parse(row.get("to"));
        assertThat(from).isBeforeOrEqualTo(to);
        assertThat(row.get("timezone")).isEqualTo("Asia/Dhaka");
        assertThat(row.get("generatedAt")).matches(CSV_TIME);
        assertThat(row.get("dataAsOf")).matches(CSV_TIME);
        assertThat(row.get("ordersPlaced")).matches(CSV_COUNT);
        for (String key : List.of("originalOrderValue", "collected", "refunded")) {
            assertThat(row.get(key)).as(key).matches(CSV_MONEY);
        }
        assertThat(row.get("netCollections")).matches(CSV_NET).isNotEqualTo("-0.00");
        BigDecimal collected = new BigDecimal(row.get("collected"));
        BigDecimal refunded = new BigDecimal(row.get("refunded"));
        BigDecimal net = new BigDecimal(row.get("netCollections"));
        assertThat(net).as("netCollections is collected minus refunded").isEqualByComparingTo(collected.subtract(refunded));
        var disposition = headers.allValues("Content-Disposition");
        assertThat(disposition).as("one attachment").hasSize(1);
        Matcher name = CSV_DISPOSITION.matcher(disposition.getFirst());
        assertThat(name.matches()).as("attachment name").isTrue();
        assertThat(name.group(1)).as("name from date").isEqualTo(FILE_DATE.format(from));
        assertThat(name.group(2)).as("name to date").isEqualTo(FILE_DATE.format(to));
        var report = new Report(period, from, to, row.get("dataAsOf"), Integer.parseInt(row.get("ordersPlaced")),
                new BigDecimal(row.get("originalOrderValue")), collected, refunded, net);
        return new Exported(report, OffsetDateTime.parse(row.get("generatedAt")), OffsetDateTime.parse(row.get("dataAsOf")),
                "medi-wish-report-" + name.group(1) + "-" + name.group(2) + ".csv", row);
    }

    /**
     * The file's bytes as one data row keyed by the header: a UTF-8 BOM first, every record ended by CRLF (never a bare
     * LF or CR), exactly the header of {@link #CSV_KEYS} and exactly one data row of the same width. Anything else fails
     * (a missing BOM, an LF-only file, a blank line, a changed or reordered header, a missing or a second row).
     */
    static Map<String, String> parseCsv(byte[] bytes) {
        assertThat(bytes.length).as("a BOM and content").isGreaterThan(BOM.length);
        assertThat(java.util.Arrays.copyOfRange(bytes, 0, BOM.length)).as("UTF-8 byte-order mark").containsExactly(BOM);
        String text = new String(bytes, BOM.length, bytes.length - BOM.length, StandardCharsets.UTF_8);
        assertThat(text).as("every record ends with CRLF").endsWith("\r\n");
        assertThat(text.replace("\r\n", "")).as("no bare CR or LF").doesNotContain("\r").doesNotContain("\n");
        var records = new ArrayList<List<String>>();
        try (var reader = CsvReader.builder().skipEmptyLines(false).extraFieldStrategy(FieldMismatchStrategy.IGNORE)
                .missingFieldStrategy(FieldMismatchStrategy.IGNORE).ofCsvRecord(text)) {
            reader.stream().map(CsvRecord::getFields).forEach(records::add);
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
        assertThat(records).as("a header and one data row").hasSize(2);
        assertThat(records.getFirst()).as("header").containsExactlyElementsOf(CSV_KEYS);
        assertThat(records.getLast()).as("data row width").hasSameSizeAs(CSV_KEYS);
        var row = new LinkedHashMap<String, String>();
        for (int i = 0; i < CSV_KEYS.size(); i++) row.put(CSV_KEYS.get(i), records.getLast().get(i));
        return row;
    }

    /**
     * An accepted export of {@code query}, held against everything it must equal: the JSON summary of the same query (all
     * figures and the period), the SQL oracle for the file's own dates, and the time rule (one second of skew):
     * {@code generatedAt} within the request, {@code dataAsOf} not after {@code generatedAt}. Never {@code 500}.
     */
    Exported expectExport(CatalogTestApi.Actor actor, String query) throws Exception {
        Instant started = Instant.now();
        var response = export(actor, query);
        Instant finished = Instant.now();
        var file = expectCsv(response);
        assertThat(file.generatedAt().toInstant()).as("generatedAt is the request's time")
                .isBetween(started.minusSeconds(1), finished.plusSeconds(1));
        assertThat(file.dataAsOf().toInstant()).as("dataAsOf is not after generatedAt")
                .isBeforeOrEqualTo(file.generatedAt().toInstant().plusSeconds(1));
        var summary = report(actor, query);
        assertThat(file.report().sameAs(summary)).as("the file equals the JSON summary of %s", query).isTrue();
        assertThat(file.report().netCollections()).isEqualByComparingTo(summary.netCollections());
        assertThat(file.report().figures()).as("oracle %s to %s", summary.from(), summary.to())
                .isEqualTo(figures(summary.from(), summary.to()));
        return file;
    }

    Exported expectExport(CatalogTestApi.Actor actor, LocalDate from, LocalDate to) throws Exception {
        return expectExport(actor, range(from, to));
    }

    // ---- The oracle: the rule restated in SQL, independent of the production statement ----

    /**
     * The four measures for the inclusive Asia/Dhaka days, from the whole schema: Orders by {@code placed_at}, active
     * collections by {@code collected_at}, Refunds by {@code refunded_on}; a Dhaka calendar date per row, so nothing
     * depends on the session time zone or the production bounds.
     */
    Figures figures(LocalDate from, LocalDate to) throws SQLException {
        return api.database().query("SELECT "
                + "(SELECT count(*) FROM orders WHERE (placed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(original_total), 0) FROM orders "
                + "  WHERE (placed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(amount), 0) FROM cod_collections WHERE voided_at IS NULL "
                + "  AND (collected_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(amount), 0) FROM refunds WHERE refunded_on BETWEEN ?::date AND ?::date)",
                row -> new Figures(row.getLong(1), row.getBigDecimal(2), row.getBigDecimal(3), row.getBigDecimal(4)),
                from.toString(), to.toString(), from.toString(), to.toString(), from.toString(), to.toString(),
                from.toString(), to.toString()).getFirst();
    }

    /** The figures of one Order alone, for the same days. */
    Figures figures(String orderId, LocalDate from, LocalDate to) throws SQLException {
        return api.database().query("SELECT "
                + "(SELECT count(*) FROM orders WHERE id = ?::uuid "
                + "  AND (placed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(original_total), 0) FROM orders WHERE id = ?::uuid "
                + "  AND (placed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(amount), 0) FROM cod_collections WHERE order_id = ?::uuid AND voided_at IS NULL "
                + "  AND (collected_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ?::date AND ?::date), "
                + "(SELECT coalesce(sum(amount), 0) FROM refunds WHERE order_id = ?::uuid "
                + "  AND refunded_on BETWEEN ?::date AND ?::date)",
                row -> new Figures(row.getLong(1), row.getBigDecimal(2), row.getBigDecimal(3), row.getBigDecimal(4)),
                orderId, from.toString(), to.toString(), orderId, from.toString(), to.toString(), orderId,
                from.toString(), to.toString(), orderId, from.toString(), to.toString()).getFirst();
    }

    // ---- Fixtures: an Order's events on chosen days ----

    /**
     * A Delivered Order of {@code total}, not yet collected, whose placement and every status, review, assignment,
     * revision and cancellation time is moved to {@code placed}, then whose Delivered time is moved to {@code delivered}.
     * {@code customer} null is a guest Order.
     */
    ManualReviewTestApi.Placed delivered(String total, CatalogTestApi.Actor customer, Instant placed, Instant delivered)
            throws Exception {
        var order = refunds.deliveredOfTotal(total, customer, staff, assignee);
        shiftOrderTo(order.id(), placed);
        moveDeliveredTo(order.id(), delivered);
        return order;
    }

    /**
     * Records the collection through the API at {@code collectedAt} (floored to the minute by the client form); the
     * payable total when {@code amount} is null. A short or over amount carries the note the API requires. Asserts
     * {@code 200}.
     */
    void collect(ManualReviewTestApi.Placed order, String amount, Instant collectedAt) throws Exception {
        BigDecimal payable = collections.payable(order.id());
        String sent = amount == null ? CodCollectionTestApi.text(payable) : amount;
        String note = new BigDecimal(sent).compareTo(payable) == 0 ? null : CodCollectionTestApi.NOTE;
        var response = collections.recordCollection(staff, order.id(), refunds.version(order.id()), sent, collectedAt, note);
        assertThat(response.statusCode()).as("record collection").isEqualTo(200);
    }

    /** A delivered Order collected in full: placed, delivered and collected at the given instants. */
    ManualReviewTestApi.Placed collected(String total, CatalogTestApi.Actor customer, Instant placed, Instant delivered,
                                         Instant collectedAt) throws Exception {
        var order = delivered(total, customer, placed, delivered);
        collect(order, null, collectedAt);
        return order;
    }

    /** The standard fixture Order of total {@link #P}: placed, delivered and collected on the given instants. */
    ManualReviewTestApi.Placed collectedP(CatalogTestApi.Actor customer, Instant placed, Instant delivered,
                                          Instant collectedAt) throws Exception {
        return collected(P, customer, placed, delivered, collectedAt);
    }

    /**
     * An Order whose quantity of the pack line was revised down before dispatch, then delivered and collected at the
     * revised (lower) payable total on the given instants; its {@code original_total} is the higher placement total.
     */
    ManualReviewTestApi.Placed revisedCollected(CatalogTestApi.Actor customer, Instant placed, Instant delivered,
                                                Instant collectedAt) throws Exception {
        var products = revisions.revisionProducts();
        var order = revisions.threePackOrder(products, customer);
        String id = order.id();
        revisions.revised(staff, id, OrderRevisionTestApi.to(revisions.lineOf(id, products.pack()), 2));
        revisions.ready(staff, order, assignee, false);
        dispatch.pickedUp(assignee, id);
        assertThat(outcomes.delivered(assignee.session(), id, review.version(id)).statusCode()).as("delivered")
                .isEqualTo(200);
        assertThat(collections.payable(id)).as("revised below the placed total").isLessThan(originalTotal(id));
        shiftOrderTo(id, placed);
        moveDeliveredTo(id, delivered);
        collect(order, null, collectedAt);
        return order;
    }

    /** A plain Order placed at {@code placed} and cancelled by staff before dispatch. */
    ManualReviewTestApi.Placed cancelledBeforeDispatch(CatalogTestApi.Actor customer, Instant placed) throws Exception {
        var order = review.plain(customer);
        cancels.cancelledOrder(staff, order);
        shiftOrderTo(order.id(), placed);
        return order;
    }

    /**
     * A plain Order cancelled after dispatch: out for delivery, the cancellation requested, then recorded Returned.
     * Placed at {@code placed}; never collected.
     */
    ManualReviewTestApi.Placed cancelledAfterDispatchAndReturned(CatalogTestApi.Actor customer, Instant placed)
            throws Exception {
        var order = requests.outOrder(customer, staff, assignee);
        requests.requestedOrder(staff, order, CancellationRequestTestApi.CUSTOMER_REQUEST);
        assertThat(outcomes.returned(staff, order.id(), review.version(order.id())).statusCode()).as("returned")
                .isEqualTo(200);
        shiftOrderTo(order.id(), placed);
        return order;
    }

    /** {@code orders.original_total}: what the placement day counts, whatever happened to the Order since. */
    BigDecimal originalTotal(String orderId) throws SQLException {
        return api.database().single("SELECT original_total FROM orders WHERE id = ?::uuid", BigDecimal.class, orderId);
    }

    /**
     * One Refund of {@code amount} dated {@code on}: the customer's request (an account or guest Order), the staff
     * approval and the staff record, each asserted. The date must lie from the collection's Dhaka day to today.
     */
    void refund(ManualReviewTestApi.Placed order, String amount, LocalDate on) throws Exception {
        var pending = refunds.pending(order, staff);
        refunds.approve(pending, staff, amount);
        refunds.recordedRefund(staff, order.id(), amount, on, RefundTestApi.syntheticRefundReference(), null);
    }

    /**
     * An over-payable collection {@code excess} above the payable total, then the staff approval and record of the
     * automatic {@code COLLECTION_EXCESS} request dated {@code on}. The collection is at {@code collectedAt}.
     */
    void collectOverAndRefundExcess(ManualReviewTestApi.Placed order, String excess, Instant collectedAt, LocalDate on)
            throws Exception {
        BigDecimal payable = collections.payable(order.id());
        collect(order, CodCollectionTestApi.text(payable.add(new BigDecimal(excess))), collectedAt);
        refunds.approved(staff, order.id(), excess);
        refunds.recordedRefund(staff, order.id(), excess, on, RefundTestApi.syntheticRefundReference(), null);
    }

    /**
     * Moves the Order's placement to {@code placedAt} and every other time of its history by the same interval: the
     * status changes, reviews, assignments, revisions, cancellation request and its notes, and {@code dispatched_at}.
     * The fixture keeps its order of events, so every time rule of the commands still holds.
     */
    void shiftOrderTo(String orderId, Instant placedAt) throws SQLException {
        String delta = api.database().single("SELECT (?::timestamptz - placed_at)::text FROM orders WHERE id = ?::uuid",
                String.class, placedAt.truncatedTo(ChronoUnit.MICROS).toString(), orderId);
        assertThat(api.database().update("UPDATE orders SET placed_at = placed_at + ?::interval, "
                + "dispatched_at = dispatched_at + ?::interval WHERE id = ?::uuid", delta, delta, orderId)).isOne();
        api.database().update("UPDATE order_status_changes SET occurred_at = occurred_at + ?::interval "
                + "WHERE order_id = ?::uuid", delta, orderId);
        api.database().update("UPDATE order_reviews SET occurred_at = occurred_at + ?::interval WHERE order_id = ?::uuid",
                delta, orderId);
        api.database().update("UPDATE order_assignments SET occurred_at = occurred_at + ?::interval "
                + "WHERE order_id = ?::uuid", delta, orderId);
        api.database().update("UPDATE order_revisions SET occurred_at = occurred_at + ?::interval "
                + "WHERE order_id = ?::uuid", delta, orderId);
        api.database().update("UPDATE cancellation_requests SET requested_at = requested_at + ?::interval "
                + "WHERE order_id = ?::uuid", delta, orderId);
        api.database().update("UPDATE cancellation_request_notes SET noted_at = noted_at + ?::interval "
                + "WHERE order_id = ?::uuid", delta, orderId);
    }

    /**
     * Moves only the processing times: the active collection's {@code recorded_at} (never before its
     * {@code collected_at}) and the Order's Refunds' {@code recorded_at}; null leaves one alone. The money dates
     * ({@code collected_at}, {@code refunded_on}) do not move, so a figure that followed them would still be right.
     */
    void processedAt(String orderId, Instant collectionRecordedAt, Instant refundRecordedAt) throws SQLException {
        if (collectionRecordedAt != null) {
            assertThat(api.database().update("UPDATE cod_collections SET recorded_at = ?::timestamptz "
                    + "WHERE order_id = ?::uuid AND voided_at IS NULL",
                    collectionRecordedAt.truncatedTo(ChronoUnit.MICROS).toString(), orderId)).isOne();
        }
        if (refundRecordedAt != null) {
            assertThat(api.database().update("UPDATE refunds SET recorded_at = ?::timestamptz WHERE order_id = ?::uuid",
                    refundRecordedAt.truncatedTo(ChronoUnit.MICROS).toString(), orderId)).isPositive();
        }
    }

    /** Moves only the Delivered status change: the Delivered day alone must not move any figure. */
    void moveDeliveredTo(String orderId, Instant at) throws SQLException {
        assertThat(api.database().update("UPDATE order_status_changes SET occurred_at = ?::timestamptz "
                + "WHERE order_id = ?::uuid AND to_status = 'DELIVERED'", at.truncatedTo(ChronoUnit.MICROS).toString(),
                orderId)).isOne();
    }

    // ---- Read-only evidence ----

    /**
     * One content hash per table of the run schema, except the tables a read may change by itself (sessions' last use,
     * refresh tokens, the notification outbox and deliveries): equal maps mean the reads wrote nothing else.
     */
    Map<String, String> tableHashes() throws SQLException {
        return api.catalog().tableHashes(VOLATILE);
    }

    /** Prepared statements run while {@code request} is answered; the request itself is asserted {@code 200}. */
    <T> long statementCount(Callable<HttpResponse<T>> request) throws Exception {
        var counted = statements(request);
        assertThat(counted.response().statusCode()).as("counted request").isEqualTo(200);
        return counted.statements();
    }

    /** One answer (a text or a byte body) and the prepared statements run while it was produced. */
    record Counted<T>(HttpResponse<T> response, long statements) {}

    /** {@code request} and the prepared statement count of the whole request, whatever its status. */
    <T> Counted<T> statements(Callable<HttpResponse<T>> request) throws Exception {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var response = request.call();
        return new Counted<>(response, statistics.getPrepareStatementCount());
    }

    /**
     * {@code count} synthetic Orders placed on the Dhaka {@code day}, one second apart from its first instant, cloned
     * from the oldest Order of the schema with a new id, Tracking Number and placement id (the Order's money columns
     * satisfy the table CHECKs as copied). For the statement-count cases: a day with 5,000 Orders.
     */
    void bulkOrders(int count, LocalDate day) throws SQLException {
        assertThat(count).isBetween(1, 80_000);
        assertThat(api.database().update(CLONE_ORDERS, cloned + 1, cloned + count,
                midnight(day).plusSeconds(1).toString(), cloned + 1, "1 second")).isEqualTo(count);
        cloned += count;
    }

    /**
     * Ticket 49 volume: {@code count} clones of the oldest Order (which the caller made Delivered and collected), each
     * with a copy of that Order's lines and a collection of its original total at its placement; placed one second
     * apart from {@code from}. One SQL statement, so the schema then holds {@code count} more Delivered, paid Orders and
     * {@code count} times the template's lines. The connection's read timeout is lifted for the seeding only.
     */
    void bulkSales(int count, Instant from) throws SQLException {
        assertThat(count).isBetween(1, 80_000);
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var insert = connection.prepareStatement("WITH made AS (" + CLONE_ORDERS
                    + " RETURNING id, placed_at, original_total), "
                    + "copied AS (INSERT INTO order_lines SELECT r.* FROM made CROSS JOIN order_lines l "
                    + "CROSS JOIN LATERAL jsonb_populate_record(l, jsonb_build_object('order_id', made.id)) r "
                    + "WHERE l.order_id = (SELECT id FROM orders ORDER BY placed_at, id LIMIT 1) RETURNING order_id) "
                    + "INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at) "
                    + "SELECT gen_random_uuid(), id, original_total, placed_at, 1, placed_at FROM made")) {
                insert.setObject(1, cloned + 1);
                insert.setObject(2, cloned + count);
                insert.setObject(3, from.toString());
                insert.setObject(4, cloned + 1);
                insert.setObject(5, "1 second");
                assertThat(insert.executeUpdate()).as("collections").isEqualTo(count);
            }
            cloned += count;
            try (var analyze = connection.createStatement()) {
                analyze.execute("ANALYZE orders, order_lines, cod_collections");
            }
        }
    }

    /** {@link #bulkSales(int, Instant)} from the given Order, for a schema whose oldest Order belongs to another test. */
    void bulkSales(int count, Instant from, String templateOrderId) throws SQLException {
        assertThat(count).isBetween(1, 80_000);
        String oldest = "(SELECT id FROM orders ORDER BY placed_at, id LIMIT 1)";
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var insert = connection.prepareStatement("WITH made AS (" + CLONE_ORDERS.replace(oldest, "?::uuid")
                    + " RETURNING id, placed_at, original_total), "
                    + "copied AS (INSERT INTO order_lines SELECT r.* FROM made CROSS JOIN order_lines l "
                    + "CROSS JOIN LATERAL jsonb_populate_record(l, jsonb_build_object('order_id', made.id)) r "
                    + "WHERE l.order_id = ?::uuid RETURNING order_id) "
                    + "INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at) "
                    + "SELECT gen_random_uuid(), id, original_total, placed_at, 1, placed_at FROM made")) {
                insert.setObject(1, cloned + 1);
                insert.setObject(2, cloned + count);
                insert.setObject(3, from.toString());
                insert.setObject(4, cloned + 1);
                insert.setObject(5, "1 second");
                insert.setString(6, templateOrderId);
                insert.setString(7, templateOrderId);
                assertThat(insert.executeUpdate()).as("collections").isEqualTo(count);
            }
            cloned += count;
            try (var analyze = connection.createStatement()) {
                analyze.execute("ANALYZE orders, order_lines, cod_collections");
            }
        }
    }

    /**
     * The K16 volume (implementation plan 5.3) by one SQL statement: 100,000 clones of the oldest Order placed evenly over
     * the Dhaka days {@code from} to {@code to}, a collection on four in five (80,000) and a completed request with its
     * Refund on one in fifty (2,000), each dated at its Order's placement; then {@code ANALYZE}. The connection's read
     * timeout is lifted for the seeding only.
     */
    void seedVolume(LocalDate from, LocalDate to) throws SQLException {
        int orders = 100_000;
        long seconds = (ChronoUnit.DAYS.between(from, to) + 1) * 86_400;
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var insert = connection.prepareStatement("WITH made AS (" + CLONE_ORDERS
                    + " RETURNING id, placed_at, original_total), "
                    + "numbered AS (SELECT made.*, row_number() OVER (ORDER BY placed_at, id) AS n FROM made), "
                    + "cash AS (INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, "
                    + "recorded_at) SELECT gen_random_uuid(), id, original_total, placed_at, 1, placed_at FROM numbered "
                    + "WHERE n % 5 <> 0), "
                    + "requests AS (INSERT INTO refund_requests (id, order_id, source, state, requested_amount, "
                    + "customer_reason, requested_at, order_version, approved_amount, decision_reason, decided_at, "
                    + "decided_order_version) SELECT gen_random_uuid(), id, 'CUSTOMER', 'COMPLETED', 1.00, 'synthetic', "
                    + "placed_at, 2, 1.00, 'synthetic', placed_at, 3 FROM numbered WHERE n % 50 = 1 "
                    + "RETURNING id, order_id, requested_at) "
                    + "INSERT INTO refunds (id, order_id, refund_request_id, amount, refunded_on, reference, "
                    + "recorded_at, order_version) SELECT gen_random_uuid(), order_id, id, 1.00, "
                    + "(requested_at AT TIME ZONE 'Asia/Dhaka')::date, 'SYNTHETIC', requested_at, 4 FROM requests")) {
                insert.setObject(1, cloned + 1);
                insert.setObject(2, cloned + orders);
                insert.setObject(3, midnight(from).toString());
                insert.setObject(4, cloned + 1);
                insert.setObject(5, seconds * 1_000_000 / orders + " microseconds");
                assertThat(insert.executeUpdate()).as("Refunds").isEqualTo(2_000);
            }
            cloned += orders;
            try (var analyze = connection.createStatement()) {
                analyze.execute("ANALYZE orders, cod_collections, refunds");
            }
        }
    }
}
