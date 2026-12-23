package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.D;
import static bd.mediwish.catalog.MostSoldTestApi.Run;
import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 Most Sold on one running application and one schema: the untouched store, Orders that do not qualify, Seed M
 * with its privacy checks, the edges of the placed window, money events, the cut at ten and the read-time filter, the
 * run day, the statement cost, the poll and the reads at volume. Fixtures lie in the real past; only run instants are
 * chosen.
 *
 * <p>Every test has its own window: a test in slot {@code s} takes the business date {@code D - 31 s} days and shifts
 * each placed, delivered, collected and run instant by the same days ({@link #in}), so no test sees another's Orders
 * (a window holds 30 days). Slots 1 and 3 stay empty; Seed M keeps its fixed dates in slot 0. The order is fixed: the
 * never-calculated store is first, the cut at ten precedes its read-time filter, and the restarts and then the volume
 * test are last.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("E2E-49 Most Sold (@cross-14-49, @cross-36-49, @cross-38-49, @cross-39-49, @cross-41-49, @cross-42-49, "
        + "@cross-43-49, @cross-46-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldIT {
    private static final Duration DAY = Duration.ofDays(1);
    /** 03:00 Dhaka on D. */
    private static final Instant RUN_AT = T0.minus(Duration.ofMinutes(30));
    /** The units of thirteen Products, two pairs of them tied. */
    private static final int[] UNITS = {13, 12, 11, 10, 10, 8, 7, 7, 5, 4, 3, 2, 1};
    /**
     * Orders of the volume test: at this size a report, work-queue or Most Sold statement that scans all rows again
     * for each row runs past the 3 s socket timeout; at 50 Orders it does not.
     */
    private static final int VOLUME = 20_000;

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private CatalogTestApi.Actor moderator;
    private final List<String> thirteen = new ArrayList<>();
    private final MostSoldTestApi.Tally thirteenTally = new MostSoldTestApi.Tally();

    @BeforeAll
    void start() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        customer = stack.notifications().customer(false).actor();
        moderator = stack.moderator();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { stack.notifications().drain(); }

    /** {@code instant} moved back by the days of window slot {@code slot}. */
    private static Instant in(int slot, Instant instant) { return instant.minus(Duration.ofDays(31L * slot)); }

    private static Map<String, Long> asMap(List<Map.Entry<String, Long>> ranked) {
        var map = new LinkedHashMap<String, Long>();
        ranked.forEach(entry -> map.put(entry.getKey(), entry.getValue()));
        return map;
    }

    /** Both reads list exactly {@code expected}, in that order, and agree with each other. */
    private void assertLists(List<String> expected) throws Exception {
        assertThat(MostSoldTestApi.ids(most.publicRead())).containsExactlyElementsOf(expected);
        assertThat(MostSoldTestApi.productIds(most.staffItems())).containsExactlyElementsOf(expected);
        most.assertParity();
    }

    /** Both reads are empty and the staff read shows the inclusive Dhaka dates of the run's window. */
    private void assertEmptyLists(Instant calculatedAt, String windowStart, String windowEnd) throws Exception {
        assertThat(most.ranking()).as("stored ranking").isEmpty();
        assertThat(most.publicRead()).as("public read").isEmpty();
        var staff = most.staffRead();
        assertThat(staff.get("items")).as("staff read").isEqualTo(List.of());
        assertThat(OffsetDateTime.parse((String) staff.get("calculatedAt")).toInstant()).isEqualTo(calculatedAt);
        assertThat(staff.get("windowStart")).as("D - 30 as an inclusive Dhaka date").isEqualTo(windowStart);
        assertThat(staff.get("windowEnd")).as("D - 1 as an inclusive Dhaka date").isEqualTo(windowEnd);
    }

    // E2E-49-10a
    @Test
    @Order(1)
    @Tag("regression")
    @DisplayName("E2E-49-10a a store never calculated answers empty lists and null dates")
    void aStoreNeverCalculatedAnswersEmptyLists() throws Exception {
        assertThat(most.runRow().calculated()).isFalse();
        var response = most.publicResponse(null, "");
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo("{\"items\":[]}");
        assertThat(most.publicRead()).isEmpty();
        for (var actor : List.of(moderator, stack.admin())) {
            var body = most.staffRead(actor);
            assertThat(body).containsEntry("calculatedAt", null).containsEntry("windowStart", null)
                    .containsEntry("windowEnd", null).containsEntry("items", List.of());
        }
    }

    // E2E-49-10b, 12c, 12d and 14a: slot 4
    @Test
    @Order(2)
    @Tag("regression")
    @DisplayName("E2E-49-10b Orders that do not qualify leave an empty ranking; an Out Order, an Out Order with a "
            + "request and a Delivered unpaid Order count once delivered and collected (12c, 12d, 14a)")
    void nonQualifyingOrdersLeaveAnEmptyRanking() throws Exception {
        String flagged = most.flaggedProduct("Strip of 10", "71.00");
        most.placedAt(customer, in(4, placed(0)), item(most.plain(), 1));
        most.cancelled(customer, in(4, placed(1)), item(most.plain(), 2));
        most.reviewRejected(customer, in(4, placed(2)), item(flagged, 3));
        String unpaid = most.plain();
        var unpaidOrder = most.unpaid(customer, in(4, placed(3)), item(unpaid, 4));
        String out = most.plain();
        var outOrder = most.outAt(customer, in(4, placed(4)), item(out, 5));
        String requested = most.plain();
        var requestedOrder = most.outWithRequestAt(customer, in(4, placed(5)), item(requested, 6));
        most.failedAt(customer, in(4, placed(6)), item(most.plain(), 7));
        var failedReturned = most.returnedAt(customer, in(4, placed(7)), false, item(most.plain(), 8));
        var requestReturned = most.returnedAt(customer, in(4, placed(8)), true, item(most.plain(), 9));

        most.runAt(in(4, T0));

        assertThat(most.runRow()).isEqualTo(Run.of(in(4, T0)));
        assertEmptyLists(in(4, T0), "2026-07-12", "2026-08-10");
        assertThat(api.database().single("SELECT count(*) FROM order_reviews WHERE decision = 'REJECTED'", Long.class))
                .as("the review rejection exists").isOne();

        for (var order : List.of(outOrder, requestedOrder)) {
            most.deliver(order);
            stack.reports().moveDeliveredTo(order.id(), in(4, T0.minus(Duration.ofHours(1))));
            most.collect(order, in(4, T0.minus(Duration.ofMinutes(30))));
        }
        most.collect(unpaidOrder, in(4, placed(3)).plus(Duration.ofHours(2)));
        most.runAt(in(4, at(1)));

        assertThat(most.ranking()).as("delivered and collected").containsExactlyEntriesOf(
                asMap(List.of(Map.entry(requested, 6L), Map.entry(out, 5L), Map.entry(unpaid, 4L))));
        for (var untouched : List.of(failedReturned, requestReturned, requestedOrder)) {
            assertThat(api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid",
                    Long.class, untouched.id())).as("no Refund request for %s", untouched.tracking()).isZero();
        }
    }

    // E2E-49-11a, 11b, 11e, 11f, 11g, 16a and 16h: slot 0
    @Test
    @Order(3)
    @Tag("regression")
    @Tag("security")
    @DisplayName("E2E-49-11a Seed M lists exactly ten Products; guest and closing-account Orders count, the public body "
            + "and the logs carry no customer, Order or money value, reads write nothing and a rerun does not add up")
    void seedMProducesTheHandComputedRanking(CapturedOutput output) throws Exception {
        var seed = MostSoldSeed.build(most, stack);
        most.runAt(at(1));

        assertThat(most.runRow()).isEqualTo(Run.of(at(1)));
        var ranking = most.ranking();
        assertThat(ranking).containsExactlyEntriesOf(asMap(seed.stored.ranked()));
        assertThat(ranking).containsEntry(seed.pf, 20L).doesNotContainKey(seed.pj);
        var cards = most.publicRead();
        var items = most.staffItems();
        assertThat(cards).hasSize(10);
        assertThat(MostSoldTestApi.ids(cards)).containsExactlyElementsOf(seed.expectedList());
        assertThat(MostSoldTestApi.productIds(items)).containsExactlyElementsOf(seed.expectedList());
        assertThat(MostSoldTestApi.units(items)).containsExactlyElementsOf(seed.expectedUnits());
        assertThat(MostSoldTestApi.units(items)).containsExactly(8L, 7L, 5L, 5L, 4L, 4L, 3L, 3L, 2L, 1L);
        assertThat(MostSoldTestApi.ids(cards)).doesNotContain(seed.pf, seed.pj);
        most.assertParity();
        assertThat(most.staffRead(stack.admin()).get("items")).isEqualTo(most.staffRead().get("items"));

        assertThat(most.stored(seed.pk)).as("guest and closing account: the guest Order").isEqualTo(3);
        assertThat(most.stored(seed.pl)).as("guest and closing account: the closing account").isEqualTo(4);
        assertThat(MostSoldTestApi.ids(most.publicRead())).as("guest and closing account: listed")
                .contains(seed.pk, seed.pl);
        assertThat(api.database().single("SELECT count(*) FROM orders WHERE id = ?::uuid AND status = 'DELIVERED'",
                Long.class, seed.closingOrder.id())).as("guest and closing account: its Order").isOne();

        var owner = stack.notifications().customer(true);
        assertPublicBodyLeaksNothing(seed, owner.actor());

        var tables = stack.reports().tableHashes();
        for (int i = 0; i < 2; i++) {
            most.publicRead();
            most.staffRead();
        }
        assertThat(stack.reports().tableHashes()).as("reads write nothing").isEqualTo(tables);
        assertThat(most.runRow()).as("reads write nothing: the run row").isEqualTo(Run.of(at(1)));

        most.runAt(at(2));
        assertThat(most.runRow()).as("rerun").isEqualTo(Run.of(at(2)));
        assertThat(most.ranking()).as("rerun: no accumulation").containsExactlyEntriesOf(ranking);
        assertThat(MostSoldTestApi.ids(most.publicRead())).as("rerun").containsExactlyElementsOf(seed.expectedList());
        assertThat(MostSoldTestApi.units(most.staffItems())).as("rerun").containsExactlyElementsOf(seed.expectedUnits());

        most.publicRead(owner.actor());
        assertError(most.staffResponse(moderator, "?x=1"), 400, "INVALID_REQUEST");
        assertError(most.staffResponse(null, ""), 401, "AUTHENTICATION_REQUIRED");
        assertError(most.staffResponse(owner.actor(), ""), 403, "ACCESS_DENIED");
        var secrets = new ArrayList<>(seed.identifiers);
        secrets.addAll(List.of(owner.mobile(), owner.email(), owner.actor().token(),
                owner.actor().userId().toString(), moderator.token(), stack.admin().token()));
        for (var contact : api.database().query("SELECT recipient_name, mobile, address_line, city FROM orders",
                row -> List.of(row.getString(1), row.getString(2), row.getString(3), row.getString(4)))) {
            secrets.addAll(contact);
        }
        assertThat(output.getAll()).as("logs: positive controls").contains("Most Sold recalculated")
                .contains("\"message\":\"HTTP response status=");
        assertThat(output.getAll()).as("logs").doesNotContain("Most Sold recalculation failed");
        assertOmits("captured output", output.getAll(), secrets);
    }

    /**
     * The public read is the same for a visitor, a Customer and a Moderator, carries card keys only and no Seed M
     * identifier or amount as a value.
     */
    private void assertPublicBodyLeaksNothing(MostSoldSeed seed, CatalogTestApi.Actor owner) throws Exception {
        var response = most.publicResponse(null, "");
        assertThat(response.statusCode()).as("public body").isEqualTo(200);
        for (var caller : List.of(owner, moderator)) {
            assertThat(json(most.publicResponse(caller, ""))).as("public body: %s", caller.role())
                    .isEqualTo(json(response));
        }
        String raw = response.body();
        var amounts = new ArrayList<BigDecimal>();
        for (String amount : api.database().query("SELECT amount::text FROM cod_collections UNION ALL "
                + "SELECT amount::text FROM refunds", row -> row.getString(1))) {
            amounts.add(new BigDecimal(amount));
        }
        assertThat(amounts).as("Seed M recorded collections and Refunds").hasSizeGreaterThan(10);
        var leaves = new ArrayList<>();
        collect(json(response), leaves);
        assertThat(leaves).isNotEmpty();
        for (Object leaf : leaves) {
            if (leaf == null) continue;
            String text = leaf.toString();
            assertThat(seed.identifiers).as("public body: an identifier appeared as a whole value").doesNotContain(text);
            try {
                var number = new BigDecimal(text);
                assertThat(amounts.stream().anyMatch(amount -> amount.compareTo(number) == 0))
                        .as("public body: a collection or Refund amount appeared as a whole value: %s", text).isFalse();
            } catch (NumberFormatException notANumber) {
                // a name, a Sale Unit or an id
            }
        }
        for (String forbidden : List.of("Recipient ", "House ", "City ", "MW-", "notify_", "catalog_", "units", "orderId",
                "trackingNumber", "userId")) {
            assertThat(raw).as("raw public body").doesNotContain(forbidden);
        }
        for (String identifier : seed.identifiers) assertThat(raw).as("raw public body").doesNotContain(identifier);
    }

    private static void collect(Object value, List<Object> leaves) {
        if (value instanceof Map<?, ?> map) map.values().forEach(inner -> collect(inner, leaves));
        else if (value instanceof List<?> list) list.forEach(inner -> collect(inner, leaves));
        else leaves.add(value);
    }

    // E2E-49-11c, 11d and 12: slot 2
    @Test
    @Order(4)
    @DisplayName("E2E-49-12 the window is the 30 Dhaka days before the run day, by placed time: its edges, a day later "
            + "and a month later")
    void theEdgesOfThePlacedWindow() throws Exception {
        Instant first = in(2, W_START);
        Instant end = in(2, W_END);
        String firstEdge = paidAt(first, 2);
        String before = paidAt(first.minusMillis(1), 3);
        String lastEdge = paidAt(end.minusMillis(1), 4);
        String runDay = paidAt(end, 5);
        String deliveredInside = most.plain();
        most.paid(customer, in(2, T0.minus(Duration.ofDays(40))), in(2, T0.minus(Duration.ofDays(10))),
                in(2, T0.minus(Duration.ofDays(9))), item(deliveredInside, 6));
        String lateDelivered = most.plain();
        most.paid(customer, in(2, T0.minus(Duration.ofDays(5))), in(2, T0.minus(Duration.ofHours(1))),
                in(2, T0.minus(Duration.ofMinutes(30))), item(lateDelivered, 8));
        String outAtFirstInstant = most.plain();
        var outOrder = most.outAt(customer, first, item(outAtFirstInstant, 11));

        most.runAt(in(2, at(1)));

        assertThat(most.stored(firstEdge)).as("placed at D-30 00:00").isEqualTo(2);
        assertThat(most.stored(before)).as("placed 1 ms before").isZero();
        assertThat(most.stored(lastEdge)).as("placed at D-1 23:59:59.999").isEqualTo(4);
        assertThat(most.stored(runDay)).as("placed at D 00:00 (the run day is outside)").isZero();
        assertThat(most.stored(deliveredInside)).as("placed T0-40d, Delivered and collected inside").isZero();
        assertThat(most.stored(lateDelivered)).as("placed inside, Delivered on D after the window").isEqualTo(8);
        assertThat(most.stored(outAtFirstInstant)).as("Out for delivery at the last run that holds it").isZero();

        // the recorded consequence (E2E-49-12e): Delivered and paid only after its last window
        most.deliver(outOrder);
        stack.reports().moveDeliveredTo(outOrder.id(), in(2, T0.minus(Duration.ofHours(1))));
        most.collect(outOrder, in(2, T0.minus(Duration.ofMinutes(30))));
        most.runAt(in(2, T0.plus(DAY)));

        assertThat(most.runRow().windowStart()).as("D + 1").isEqualTo(Instant.parse("2026-09-12T18:00:00Z"));
        assertThat(most.stored(firstEdge)).as("D + 1: placed at the old first instant leaves").isZero();
        assertThat(most.stored(before)).as("D + 1: placed 1 ms before").isZero();
        assertThat(most.stored(lastEdge)).as("D + 1: placed at D-1 23:59:59.999").isEqualTo(4);
        assertThat(most.stored(runDay)).as("D + 1: placed at D 00:00 is inside").isEqualTo(5);
        assertThat(most.stored(deliveredInside)).as("D + 1: placed T0-40d").isZero();
        assertThat(most.stored(lateDelivered)).as("D + 1: placed T0-5d").isEqualTo(8);
        assertThat(most.stored(outAtFirstInstant)).as("D + 1: delivered after its last window, never counts").isZero();

        most.runAt(in(2, T0.plus(Duration.ofDays(31))));

        assertThat(most.runRow().businessDate()).as("31 days later").isEqualTo(D.minusDays(31));
        assertEmptyLists(in(2, T0.plus(Duration.ofDays(31))), "2026-10-13", "2026-11-11");
    }

    /** A paid Order of {@code quantity} of a fresh Product placed at {@code placed} (Delivered +1 h, collected +2 h). */
    private String paidAt(Instant placed, int quantity) throws Exception {
        String product = most.plain();
        most.paid(customer, placed, item(product, quantity));
        return product;
    }

    // E2E-49-13, 14b, 14c and 14e: slot 5
    @Test
    @Order(5)
    @Tag("regression")
    @DisplayName("E2E-49-13 Refund requests, Refunds, a reduction, repeated commands and a corrected collection leave "
            + "kept units alone; a collection that is only voided removes them (14c)")
    void moneyEventsNeverChangeKeptUnits() throws Exception {
        var refunds = stack.refunds();
        var rows = new LinkedHashMap<String, String>();
        int k = 0;
        // requested, rejected, approved: not Refunds
        String product = row(rows, "Refund requested");
        refunds.pending(most.paid(customer, in(5, placed(k++)), item(product, 2)), moderator);
        product = row(rows, "Refund request rejected");
        var rejectedOrder = most.paid(customer, in(5, placed(k++)), item(product, 2));
        refunds.pending(rejectedOrder, moderator);
        refunds.rejected(moderator, rejectedOrder.id(), RefundTestApi.REJECTION);
        product = row(rows, "Refund request approved");
        var approvedOrder = most.paid(customer, in(5, placed(k++)), item(product, 2));
        refunds.pending(approvedOrder, moderator);
        refunds.approved(moderator, approvedOrder.id(), "19.50");

        product = row(rows, "partial Refund recorded");
        Instant placed = in(5, placed(k++));
        most.refund(most.paid(customer, placed, item(product, 2)), "19.50", collectedOn(placed));
        product = row(rows, "full Refund recorded");
        placed = in(5, placed(k++));
        var fullOrder = most.paid(customer, placed, item(product, 2));
        most.refund(fullOrder, stack.collections().payable(fullOrder.id()).toPlainString(), collectedOn(placed));

        product = row(rows, "collection-excess Refund");
        placed = in(5, placed(k++));
        stack.reports().collectOverAndRefundExcess(most.unpaid(customer, placed, item(product, 2)), "10.50",
                placed.plus(Duration.ofHours(2)), collectedOn(placed));

        product = row(rows, "reduction 3 to 2 with its Refund");
        placed = in(5, placed(k++));
        most.refund(most.revisedPaid(customer, placed, item(product, 3), 2), "23.50", collectedOn(placed));

        // the COD analog of repeated callbacks: the same collection body twice, the same Refund record twice
        product = row(rows, "collection and Refund bodies sent twice");
        placed = in(5, placed(k++));
        var twice = most.unpaid(customer, placed, item(product, 2));
        var collections = stack.collections();
        long version = stack.review().version(twice.id());
        var payable = collections.payable(twice.id());
        Instant collectedAt = placed.plus(Duration.ofHours(2));
        assertThat(collections.recordCollection(moderator, twice.id(), version, payable, collectedAt, null)
                .statusCode()).isEqualTo(200);
        assertError(collections.recordCollection(moderator, twice.id(), version, payable, collectedAt, null), 409,
                "STALE_UPDATE");
        assertThat(api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NULL", Long.class, twice.id())).as("one active collection").isOne();
        var pending = refunds.pending(twice, moderator);
        refunds.approve(pending, moderator, "19.50");
        var body = RefundTestApi.recordBody(refunds.version(twice.id()), "19.50", collectedOn(placed).toString(),
                RefundTestApi.syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, twice.id(), body).statusCode()).isEqualTo(200);
        assertThat(refunds.recordRefund(moderator, twice.id(), body).statusCode()).as("double submit refused")
                .isEqualTo(409);
        assertThat(api.database().single("SELECT count(*) FROM refunds WHERE order_id = ?::uuid", Long.class,
                twice.id())).as("one Refund").isOne();

        product = row(rows, "collection voided and recorded again");
        placed = in(5, placed(k++));
        var corrected = most.paid(customer, placed, item(product, 2));
        most.voidCollection(corrected);
        most.collect(corrected, placed.plus(Duration.ofHours(3)));
        String lost = row(rows, "collection voided only");
        var lostOrder = most.paid(customer, in(5, placed(k)), item(lost, 2));

        most.runAt(in(5, at(1)));
        for (var entry : rows.entrySet()) assertThat(most.stored(entry.getValue())).as(entry.getKey()).isEqualTo(2);

        most.voidCollection(lostOrder);
        most.runAt(in(5, at(2)));
        for (var entry : rows.entrySet()) {
            assertThat(most.stored(entry.getValue())).as("after the void: %s", entry.getKey())
                    .isEqualTo(entry.getValue().equals(lost) ? 0 : 2);
        }
    }

    /** A fresh Product filed under the name of its case. */
    private String row(Map<String, String> rows, String name) throws Exception {
        String product = most.plain();
        rows.put(name, product);
        return product;
    }

    private static LocalDate collectedOn(Instant placed) {
        return ReportTestApi.dhakaDate(placed.plus(Duration.ofHours(2)));
    }

    /** Thirteen Products with one paid Order each in slot 6, built once for the two tests that read them. */
    private void thirteenProducts() throws Exception {
        if (!thirteen.isEmpty()) return;
        for (int i = 0; i < UNITS.length; i++) {
            String product = most.plain("Strip of 10", (31 + i) + ".00");
            thirteen.add(product);
            most.paid(customer, in(6, placed(i)), item(product, UNITS[i]));
            thirteenTally.add(product, UNITS[i]);
        }
    }

    // E2E-49-15a and 15d: slot 6
    @Test
    @Order(6)
    @DisplayName("E2E-49-15a thirteen qualifying Products give exactly ten items, the lowest three cut, the tie pairs in "
            + "Product id order, stable across a rerun (15d)")
    void thirteenProductsAreCutAtTen() throws Exception {
        thirteenProducts();
        var top = thirteenTally.top(10);
        assertThat(top).hasSize(10);
        for (int run = 1; run <= 2; run++) {
            most.runAt(in(6, at(run)));

            assertThat(most.ranking()).as("run %d", run).hasSize(13);
            assertLists(top);
            var units = MostSoldTestApi.units(most.staffItems());
            assertThat(units).containsExactly(13L, 12L, 11L, 10L, 10L, 8L, 7L, 7L, 5L, 4L);
            assertThat(MostSoldTestApi.ids(most.publicRead()))
                    .doesNotContain(thirteen.get(10), thirteen.get(11), thirteen.get(12));
            var ids = MostSoldTestApi.productIds(most.staffItems());
            assertThat(ids.get(3).toString()).as("the tie of 10").isLessThan(ids.get(4).toString());
            assertThat(ids.get(6).toString()).as("the tie of 7").isLessThan(ids.get(7).toString());
        }
    }

    // E2E-49-15b and 15c: slot 6
    @Test
    @Order(7)
    @DisplayName("E2E-49-15b a deactivated Product leaves at once, rank 11 fills, reactivation restores the stored rank; "
            + "an unpriced Product is excluded, a Product of an inactive Category stays listed (15c, @cross-14-49)")
    void theListedFilterAtReadTime() throws Exception {
        thirteenProducts();
        most.runAt(in(6, at(3)));
        var top = thirteenTally.top(10);
        String third = thirteen.get(2);
        var runBefore = most.runRow();

        most.deactivate(third);
        var whileInactive = new ArrayList<>(thirteenTally.ranked().stream().map(Map.Entry::getKey).toList());
        whileInactive.remove(third);
        assertLists(whileInactive.subList(0, 10));
        assertThat(MostSoldTestApi.ids(most.publicRead())).contains(thirteen.get(10)).doesNotContain(third);
        assertThat(most.stored(third)).as("still stored").isEqualTo(11);

        most.reactivate(third);
        assertLists(top);
        assertThat(most.runRow()).as("no run was needed").isEqualTo(runBefore);

        // an unpriced Product with 9 units (it would rank sixth if listed): reachable only as an inactive row
        String unpriced = most.plain("Pack of 20", "67.00");
        most.paid(customer, in(6, placed(13)), item(unpriced, 9));
        // a Product with 20 units whose Category is deactivated after its Order
        var admin = stack.admin();
        var shelf = PublicCatalogIT.category(api, admin, "Most Sold inactive shelf " + PublicCatalogIT.token());
        var inShelf = PublicCatalogIT.listed(api, admin, "EQUIPMENT", DiscountTestApi.id(shelf),
                Map.of("name", "Most Sold shelf item " + PublicCatalogIT.token(), "saleUnit", "Strip of 10"), "29.00");
        String stranded = (String) inShelf.get("id");
        most.paid(customer, in(6, placed(14)), item(stranded, 20));
        assertThat(api.database().update("UPDATE products SET active = false, selling_price = NULL WHERE id = ?::uuid",
                unpriced)).isOne();
        PublicCatalogIT.categoryActive(api, admin, shelf, false);
        most.runAt(in(6, at(4)));

        assertThat(most.stored(unpriced)).as("stored with its units").isEqualTo(9);
        assertThat(most.stored(stranded)).isEqualTo(20);
        var expected = new ArrayList<String>();
        expected.add(stranded);
        expected.addAll(thirteenTally.top(9));
        assertThat(MostSoldTestApi.ids(most.publicRead()))
                .as("rank 1 is the inactive Category's Product; the old rank 10 drops out")
                .containsExactlyElementsOf(expected).doesNotContain(unpriced, thirteen.get(9));
        assertThat(MostSoldTestApi.productIds(most.staffItems())).containsExactlyElementsOf(expected);
        most.assertParity();
    }

    // E2E-49-22a to f: slot 7
    @Test
    @Order(8)
    @Tag("recovery")
    @DisplayName("E2E-49-22 a call before run-at does nothing, at run-at it runs once per date; a later run of the same "
            + "date uses the same window, the next day moves it and a stored date later than today skips")
    void beforeRunAtNothingAtRunAtARun() throws Exception {
        String oldest = most.plain();
        most.paid(customer, in(7, W_START.plus(Duration.ofHours(1))), item(oldest, 2));
        String middle = most.plain();
        most.paid(customer, in(7, T0.minus(Duration.ofDays(10))), item(middle, 3));
        var expected = asMap(List.of(Map.entry(middle, 3L), Map.entry(oldest, 2L)));
        most.resetDateBefore(in(7, RUN_AT));
        var row = most.runRow();
        var ranking = most.ranking();

        assertThat(most.runIfDueRaw(in(7, RUN_AT.minus(Duration.ofMinutes(1))))).as("02:59 Dhaka").isFalse();
        assertThat(most.runRow()).as("02:59: the run row").isEqualTo(row);
        assertThat(most.ranking()).as("02:59: the ranking").containsExactlyEntriesOf(ranking);

        assertThat(most.runIfDueRaw(in(7, RUN_AT))).as("03:00 Dhaka").isTrue();
        assertThat(most.runRow()).isEqualTo(Run.of(in(7, RUN_AT)));
        assertThat(most.ranking()).containsExactlyEntriesOf(expected);

        assertThat(most.runIfDueRaw(in(7, at(1)))).as("a second call the same day").isFalse();
        assertThat(most.runRow()).isEqualTo(Run.of(in(7, RUN_AT)));
        assertThat(most.ranking()).containsExactlyEntriesOf(expected);

        most.runAt(in(7, Instant.parse("2026-12-13T16:00:00Z")));
        assertThat(most.runRow().businessDate()).as("22:00 on D").isEqualTo(D.minusDays(7 * 31));
        assertThat(most.runRow().windowStart()).as("22:00 uses the window of 03:00").isEqualTo(in(7, W_START));
        assertThat(most.ranking()).containsExactlyEntriesOf(expected);

        most.runAt(in(7, T0.plus(DAY)));
        assertThat(most.runRow().windowStart()).as("D + 1").isEqualTo(Instant.parse("2026-04-10T18:00:00Z"));
        assertThat(most.stored(oldest)).as("placed at the first hour of the old window").isZero();
        assertThat(most.stored(middle)).isEqualTo(3);

        row = most.runRow();
        ranking = most.ranking();
        assertThat(most.runIfDueRaw(in(7, at(3)))).as("today is D, the stored date is D + 1").isFalse();
        assertThat(most.runRow()).isEqualTo(row);
        assertThat(most.ranking()).containsExactlyEntriesOf(ranking);
    }

    // E2E-49-16d and 20a to e: slot 8
    @Test
    @Order(9)
    @Tag("performance")
    @DisplayName("E2E-49-20 a run costs four statements over 1 and 1,000 lines; the staff read costs authentication plus "
            + "two, the public read five, for 1 and 10 listed Products, under 8 KB, and no read runs the job")
    void aRunCostsFourStatements() throws Exception {
        String template = most.plain();
        var order = most.paid(customer, in(8, placed(0)), item(template, 3));
        var one = most.countedRunAt(in(8, at(2)));
        assertThat(one.ran()).isTrue();
        assertThat(one.statements()).as("1 line: lock select, delete, insert-select, run-row update").isEqualTo(4);
        assertThat(most.stored(template)).isEqualTo(3);

        stack.reports().bulkSales(999, in(8, placed(1)), order.id(), 0);
        var thousand = most.countedRunAt(in(8, at(3)));
        assertThat(thousand.ran()).isTrue();
        assertThat(thousand.statements()).as("1,000 lines").isEqualTo(4);
        assertThat(most.stored(template)).as("each line carries 3 units").isEqualTo(3_000);

        var refused = stack.reports().statements(() -> most.staffResponse(moderator, "?x=1"));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        long authentication = refused.statements();
        assertThat(bareQueryCost()).as("a bare ? runs no ranking statement either").isEqualTo(authentication);
        assertReadCosts(authentication, 1);

        for (int i = 0; i < 9; i++) most.paid(customer, in(8, placed(3 + i)), item(most.plain(), 1 + i));
        most.runAt(in(8, at(4)));
        assertReadCosts(authentication, 10);

        most.resetDateBefore(in(8, at(4)));
        var row = most.runRow();
        for (int i = 0; i < 5; i++) {
            most.staffRead();
            most.publicRead();
        }
        assertThat(most.runRow()).as("no read ran the job, even with the stored date a day behind").isEqualTo(row);
    }

    private void assertReadCosts(long authentication, int listed) throws Exception {
        var staff = stack.reports().statements(() -> most.staffResponse(moderator, ""));
        var visitor = stack.reports().statements(() -> most.publicResponse(null, ""));
        assertThat(staff.statements()).as("staff read, %d listed: authentication plus RUN and TOP", listed)
                .isEqualTo(authentication + 2);
        assertThat(visitor.statements()).as("public read, %d listed", listed).isEqualTo(5);
        for (var response : List.of(staff.response(), visitor.response())) {
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).as("body, %d listed", listed)
                    .isLessThan(8 * 1024);
        }
        assertThat(most.staffItems()).hasSize(listed);
        assertThat(most.publicRead()).hasSize(listed);
    }

    /** The statements of a staff request ending in a bare {@code ?}, which only a socket can send; {@code 400}. */
    private long bareQueryCost() throws Exception {
        var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var bare = most.staffBareQuery(moderator);
        long statements = statistics.getPrepareStatementCount();
        assertThat(bare.status()).as("a bare ? is refused").isEqualTo(400);
        assertThat(bare.body()).contains("INVALID_REQUEST").doesNotContain("units");
        return statements;
    }

    // E2E-49-14d and 22g (real clock; restarts the application)
    @Test
    @Order(10)
    @Tag("recovery")
    @DisplayName("E2E-49-22g report, work-queue, collection and Refund paths never run the job (14d); the poll runs once "
            + "per business date on the real clock and later ticks skip")
    void thePollRunsOncePerBusinessDate() throws Exception {
        try {
            // run-at 00:00 makes a run due at any time of day; the worker is off, so only a wrong trigger could run it
            restart("00:00", "PT5M", false);
            most.undoDateForRealClock();
            var before = most.runRow();
            var ranking = most.ranking();

            for (String period : List.of("TODAY", "LAST_7_DAYS", "LAST_30_DAYS")) {
                assertThat(stack.reports().read(moderator, ReportTestApi.period(period)).statusCode()).isEqualTo(200);
            }
            assertThat(api.send("GET", WorkQueueTestApi.ROUTE, moderator, null).statusCode()).isEqualTo(200);
            Instant placed = in(8, placed(20));
            var order = most.unpaid(customer, placed, item(most.plain(), 3));
            most.collect(order, placed.plus(Duration.ofHours(2)));
            most.refund(order, "11.50", collectedOn(placed));
            assertThat(most.runRow()).as("nothing recalculated").isEqualTo(before);
            assertThat(most.ranking()).as("nothing recalculated").containsExactlyEntriesOf(ranking);

            restart("00:00", "PT1S", true);

            var first = awaitComputedAtChange(before.computedAt());
            assertThat(first.businessDate()).isEqualTo(ReportTestApi.dhakaDate(Instant.now()));
            for (int tick = 0; tick < 3; tick++) {
                Thread.sleep(1_100);
                assertThat(most.runRow()).as("tick %d skips", tick + 1).isEqualTo(first);
            }
        } finally {
            restart("03:00", "PT5M", false);
        }
    }

    // The application runs with the real 3 s socketTimeout, so a read that is slow only at volume fails here
    @Test
    @Order(11)
    @Tag("performance")
    @DisplayName("Over 20,000 more Orders the dated report, the work queues and a Most Sold run answer within the "
            + "socket timeout with the seeded totals")
    void theReadsAnswerAtVolume() throws Exception {
        int openEvery = 2;
        String product = most.plain();
        Instant from = in(9, placed(1));
        var template = most.paid(customer, in(9, placed(0)), item(product, 2));
        var queuesBefore = workQueues();
        stack.reports().bulkSales(VOLUME, from, template.id(), openEvery);

        // the template and every seeded Order except the open ones are Delivered and collected
        long sold = VOLUME - VOLUME / openEvery + 1;
        var total = api.database().single("SELECT original_total FROM orders WHERE id = ?::uuid", BigDecimal.class,
                template.id());
        var report = stack.reports().report(moderator, ReportTestApi.dhakaDate(in(9, placed(0))),
                ReportTestApi.dhakaDate(from.plusSeconds(VOLUME)));
        assertThat(report.ordersPlaced()).as("Orders placed").isEqualTo(VOLUME + 1);
        assertThat(report.originalOrderValue()).as("sales amount")
                .isEqualByComparingTo(total.multiply(BigDecimal.valueOf(VOLUME + 1)));
        assertThat(report.collected()).as("collected").isEqualByComparingTo(total.multiply(BigDecimal.valueOf(sold)));

        var queuesAfter = workQueues();
        var expected = new LinkedHashMap<String, Long>();
        WorkQueueTestApi.QUEUES.forEach(queue -> expected.put(queue, 0L));
        expected.put("CONFIRMED", (long) VOLUME / openEvery);
        assertThat(WorkQueueTestApi.delta(queuesBefore, queuesAfter)).as("queue counts").isEqualTo(expected);

        most.runAt(in(9, at(2)));
        assertThat(most.stored(product)).as("units of the Product").isEqualTo(2 * sold);
    }

    private Map<String, Object> workQueues() throws Exception {
        var response = api.send("GET", WorkQueueTestApi.ROUTE, moderator, null);
        assertThat(response.statusCode()).as("work-queue read").isEqualTo(200);
        return json(response);
    }

    /** A restart with these Most Sold settings; both test calendars are set again on the new application. */
    private void restart(String runAt, String checkInterval, boolean worker) throws Exception {
        api.application().restart(Map.of("app.most-sold.run-at", runAt, "app.most-sold.check-interval", checkInterval,
                "app.most-sold.worker-enabled", Boolean.toString(worker)));
        api.today(DiscountTestApi.TODAY);
        stack.reports().today(ReportTestApi.FUTURE);
    }

    /** Polls the run row until its computed time differs from {@code previous}; a timeout is a failure. */
    private Run awaitComputedAtChange(Instant previous) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (System.nanoTime() < deadline) {
            var row = most.runRow();
            if (!row.computedAt().equals(previous)) return row;
            Thread.sleep(200);
        }
        throw new AssertionError("The poll did not run within the bound");
    }
}
