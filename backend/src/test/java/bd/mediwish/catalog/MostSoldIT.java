package bd.mediwish.catalog;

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

import java.math.BigDecimal;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.Run;
import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-10 and E2E-49-11 (AC1 to AC5, I1; Tickets 35 to 43 and 46) on real PostgreSQL 18: the contract on an
 * untouched store, a run over non-qualifying Orders only, then Seed M at fixed instants: the exact ranking on both reads,
 * a rerun with no accumulation, the privacy of the public body, read-only reads, and the two window moves. One
 * application and schema hold Seed M, so the whole-list assertions of this class own the schema; the method order is
 * fixed so the untouched store comes first and the window moves last. Written test-first: the production classes do not
 * exist yet.
 */
@Tag("integration")
@Tag("contract")
@Tag("regression")
@DisplayName("E2E-49-10/11 Most Sold contract and Seed M (@cross-36-49 @cross-38-49 @cross-39-49 @cross-41-49 "
        + "@cross-42-49 @cross-43-49 @cross-46-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldIT {
    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private MostSoldSeed seed;
    private Map<String, Long> afterFirstRun;

    @BeforeAll
    void start() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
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

    private static Map<String, Long> asMap(List<Map.Entry<String, Long>> ranked) {
        var map = new LinkedHashMap<String, Long>();
        ranked.forEach(entry -> map.put(entry.getKey(), entry.getValue()));
        return map;
    }

    private static java.time.Instant instant(Object value) { return OffsetDateTime.parse((String) value).toInstant(); }

    // E2E-49-10a
    @Test
    @Order(1)
    @DisplayName("E2E-49-10a a store never calculated answers empty lists and null dates")
    void aStoreNeverCalculatedAnswersEmptyLists() throws Exception {
        assertThat(most.runRow().calculated()).isFalse();
        var response = most.publicResponse(null, "");
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo("{\"items\":[]}");
        assertThat(most.publicRead()).isEmpty();
        for (var actor : List.of(stack.moderator(), stack.admin())) {
            var body = most.staffRead(actor);
            assertThat(body).containsEntry("calculatedAt", null).containsEntry("windowStart", null)
                    .containsEntry("windowEnd", null).containsEntry("items", List.of());
        }
    }

    // E2E-49-10b
    @Test
    @Order(2)
    @DisplayName("E2E-49-10b Orders that do not qualify leave an empty ranking after a run")
    void nonQualifyingOrdersLeaveAnEmptyRanking() throws Exception {
        var customer = stack.notifications().customer(false).actor();
        String plain = most.plain();
        String flagged = most.flaggedProduct("Strip of 10", "71.00");
        most.placedAt(customer, placed(0), item(plain, 3));
        most.cancelled(customer, placed(1), item(plain, 3));
        most.reviewRejected(customer, placed(2), item(flagged, 3));
        most.returnedAt(customer, placed(3), false, item(plain, 3));
        most.unpaid(customer, placed(4), item(plain, 3));

        most.runAt(T0);

        assertThat(most.runRow()).isEqualTo(Run.of(T0));
        assertThat(most.ranking()).isEmpty();
        assertThat(most.publicRead()).isEmpty();
        var body = most.staffRead();
        assertThat(body.get("items")).isEqualTo(List.of());
        assertThat(instant(body.get("calculatedAt"))).isEqualTo(T0);
        assertThat(body.get("windowStart")).as("D - 30 as an inclusive Dhaka date").isEqualTo("2026-11-13");
        assertThat(body.get("windowEnd")).as("D - 1 as an inclusive Dhaka date").isEqualTo("2026-12-12");
        assertThat(api.database().single("SELECT count(*) FROM order_reviews WHERE decision = 'REJECTED'", Long.class))
                .as("the review rejection exists").isOne();
    }

    // E2E-49-11a
    @Test
    @Order(3)
    @DisplayName("E2E-49-11a Seed M lists exactly ten Products, units exact on staff, PF stored but unlisted, PJ absent")
    void seedMProducesTheHandComputedRanking() throws Exception {
        seed = MostSoldSeed.build(most, stack);
        most.runAt(at(1));

        assertThat(most.runRow()).isEqualTo(Run.of(at(1)));
        afterFirstRun = most.ranking();
        assertThat(afterFirstRun).containsExactlyEntriesOf(asMap(seed.stored.ranked()));
        assertThat(afterFirstRun).containsEntry(seed.pf, 20L).doesNotContainKey(seed.pj);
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
    }

    // E2E-49-11e
    @Test
    @Order(4)
    @DisplayName("E2E-49-11e the public body carries card keys only and no Seed M customer, Order or money value")
    void thePublicBodyLeaksNothing() throws Exception {
        var response = most.publicResponse(null, "");
        assertThat(response.statusCode()).isEqualTo(200);
        String raw = response.body();
        var amounts = new ArrayList<BigDecimal>();
        for (String amount : api.database().query("SELECT amount::text FROM cod_collections UNION ALL "
                + "SELECT amount::text FROM refunds", row -> row.getString(1))) {
            amounts.add(new BigDecimal(amount));
        }
        assertThat(amounts).as("Seed M recorded collections and Refunds").hasSizeGreaterThan(10);
        var leaves = new ArrayList<Object>();
        collect(json(response), leaves);
        assertThat(leaves).isNotEmpty();
        for (Object leaf : leaves) {
            if (leaf == null) continue;
            String text = leaf.toString();
            assertThat(seed.identifiers).as("an identifier appeared as a whole value").doesNotContain(text);
            try {
                var number = new BigDecimal(text);
                assertThat(amounts.stream().anyMatch(amount -> amount.compareTo(number) == 0))
                        .as("a collection or Refund amount appeared as a whole value: %s", text).isFalse();
            } catch (NumberFormatException notANumber) {
                // a name, a Sale Unit or an id
            }
        }
        for (String forbidden : List.of("Recipient ", "House ", "City ", "MW-", "notify_", "catalog_", "units", "orderId",
                "trackingNumber", "userId")) {
            assertThat(raw).as("raw public body").doesNotContain(forbidden);
        }
        for (String identifier : seed.identifiers) assertThat(raw).doesNotContain(identifier);
    }

    @SuppressWarnings("unchecked")
    private static void collect(Object value, List<Object> leaves) {
        if (value instanceof Map<?, ?> map) map.values().forEach(inner -> collect(inner, leaves));
        else if (value instanceof List<?> list) list.forEach(inner -> collect(inner, leaves));
        else leaves.add(value);
    }

    // E2E-49-11f
    @Test
    @Order(5)
    @DisplayName("E2E-49-11f twenty reads of each route write nothing")
    void readsWriteNothing() throws Exception {
        var before = stack.reports().tableHashes();
        for (int i = 0; i < 20; i++) {
            most.publicRead();
            most.staffRead();
        }
        assertThat(stack.reports().tableHashes()).isEqualTo(before);
        assertThat(most.runRow()).isEqualTo(Run.of(at(1)));
    }

    // E2E-49-11g
    @Test
    @Order(6)
    @DisplayName("E2E-49-11g a guest Order and an Order of a Customer with a closure request count like any Order")
    void guestAndClosureRequestedOrdersCount() throws Exception {
        assertThat(most.stored(seed.pk)).isEqualTo(3);
        assertThat(most.stored(seed.pl)).isEqualTo(4);
        assertThat(MostSoldTestApi.ids(most.publicRead())).contains(seed.pk, seed.pl);
        assertThat(api.database().single("SELECT count(*) FROM orders WHERE id = ?::uuid AND status = 'DELIVERED'",
                Long.class, seed.closingOrder.id())).isOne();
    }

    // E2E-49-11b
    @Test
    @Order(7)
    @DisplayName("E2E-49-11b a rerun on the same date and window gives identical rows and a new computed time")
    void aRerunDoesNotAccumulate() throws Exception {
        most.runAt(at(2));

        assertThat(most.runRow()).isEqualTo(Run.of(at(2)));
        assertThat(most.ranking()).containsExactlyEntriesOf(afterFirstRun);
        assertThat(MostSoldTestApi.ids(most.publicRead())).containsExactlyElementsOf(seed.expectedList());
        assertThat(MostSoldTestApi.units(most.staffItems())).containsExactlyElementsOf(seed.expectedUnits());
    }

    // E2E-49-11c
    @Test
    @Order(8)
    @DisplayName("E2E-49-11c a day later G2 (placed at the first window hour) leaves; G1 stays out")
    void aDayLaterTheOldestPlacedOrderLeaves() throws Exception {
        most.runAt(T0.plus(Duration.ofDays(1)));

        assertThat(most.runRow()).isEqualTo(Run.of(T0.plus(Duration.ofDays(1))));
        assertThat(most.runRow().windowStart()).isEqualTo(java.time.Instant.parse("2026-11-13T18:00:00Z"));
        var expected = new LinkedHashMap<>(afterFirstRun);
        expected.remove(seed.pg);
        assertThat(most.ranking()).containsExactlyEntriesOf(expected);
        var expectedList = new ArrayList<>(seed.expectedList());
        expectedList.remove(seed.pg);
        assertThat(expectedList).hasSize(9);
        assertThat(MostSoldTestApi.ids(most.publicRead())).containsExactlyElementsOf(expectedList);
        assertThat(MostSoldTestApi.productIds(most.staffItems())).containsExactlyElementsOf(expectedList);
    }

    // E2E-49-11d
    @Test
    @Order(9)
    @DisplayName("E2E-49-11d a month later every placed time is before the window and both lists are empty")
    void aMonthLaterTheListsAreEmpty() throws Exception {
        most.runAt(T0.plus(Duration.ofDays(31)));

        assertThat(most.runRow()).isEqualTo(Run.of(T0.plus(Duration.ofDays(31))));
        assertThat(most.runRow().businessDate()).isEqualTo(java.time.LocalDate.of(2027, 1, 13));
        assertThat(most.ranking()).isEmpty();
        assertThat(most.publicRead()).isEmpty();
        var staff = most.staffRead();
        assertThat(staff.get("items")).isEqualTo(List.of());
        assertThat(staff.get("windowStart")).as("the window moved with the run").isEqualTo("2026-12-14");
        assertThat(staff.get("windowEnd")).isEqualTo("2027-01-12");
    }
}
