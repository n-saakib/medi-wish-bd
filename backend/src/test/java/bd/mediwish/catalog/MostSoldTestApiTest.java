package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * Ticket 49 (e2e plan section 6.1, E2E-49-05): the pure parts of {@link MostSoldTestApi}. The fixed instants agree with
 * each other and lie in the real past, the two contract checkers accept the plan's bodies and refuse every deviation
 * (the integration tests rely on them for the shape of every read), and a hand-built three-Order state yields the
 * hand-computed ranking. The run driver's own refusals (a too-early or repeated {@code asOf}) are decided before the
 * application is touched, so they are proved here over a stack with no application; the date reset and its
 * all-null no-op need the database and are proved by {@code MostSoldScheduleIT}.
 */
class MostSoldTestApiTest {
    private static Map<String, Object> card(String id) {
        var image = new LinkedHashMap<String, Object>();
        image.put("url", "/media/x.webp");
        image.put("altText", "Pack");
        image.put("width", 400);
        image.put("height", 300);
        var price = new LinkedHashMap<String, Object>();
        price.put("sellingPrice", "31.00");
        price.put("mrp", "35.00");
        price.put("price", "31.00");
        price.put("saving", "0.00");
        price.put("discount", null);
        var card = new LinkedHashMap<String, Object>();
        card.put("id", id);
        card.put("name", "Synthetic " + id);
        card.put("genericName", null);
        card.put("saleUnit", "Strip of 10");
        card.put("image", image);
        card.put("price", price);
        return card;
    }

    private static Map<String, Object> publicBody(int cards) {
        var items = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < cards; i++) items.add(card("p" + i));
        var body = new LinkedHashMap<String, Object>();
        body.put("items", items);
        return body;
    }

    private static Map<String, Object> entry(String id, Object units) {
        var entry = new LinkedHashMap<String, Object>();
        entry.put("productId", id);
        entry.put("name", "Synthetic " + id);
        entry.put("saleUnit", "Pack of 20");
        entry.put("units", units);
        return entry;
    }

    private static Map<String, Object> staffBody(Object... unitCounts) {
        var items = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < unitCounts.length; i++) items.add(entry("p" + i, unitCounts[i]));
        var body = new LinkedHashMap<String, Object>();
        body.put("calculatedAt", "2026-12-12T21:30:00Z");
        body.put("windowStart", "2026-11-13");
        body.put("windowEnd", "2026-12-12");
        body.put("items", items);
        return body;
    }

    @Test
    void theFixedInstantsAgreeAndLieInThePast() {
        assertThat(MostSoldTestApi.dhakaDate(MostSoldTestApi.T0)).isEqualTo(MostSoldTestApi.D);
        assertThat(MostSoldTestApi.windowStart(MostSoldTestApi.D)).isEqualTo(MostSoldTestApi.W_START);
        assertThat(MostSoldTestApi.windowEnd(MostSoldTestApi.D)).isEqualTo(MostSoldTestApi.W_END);
        assertThat(Duration.between(MostSoldTestApi.W_START, MostSoldTestApi.W_END)).isEqualTo(Duration.ofDays(30));
        assertThat(MostSoldTestApi.T0).isAfter(MostSoldTestApi.W_END);
        assertThat(MostSoldTestApi.dhakaDate(MostSoldTestApi.W_END.minusMillis(1))).isEqualTo(MostSoldTestApi.D.minusDays(1));
        assertThat(MostSoldTestApi.at(3)).isEqualTo(Instant.parse("2026-12-12T21:33:00Z"));
        assertThat(MostSoldTestApi.dhakaDate(MostSoldTestApi.at(59))).isEqualTo(MostSoldTestApi.D);
        // T0 + 2 h is earlier than the real clock, so every fixture time can be recorded
        MostSoldTestApi.assertClockPin();
    }

    @Test
    void aRunRowIsExpectedFromTheAsOfAlone() {
        var run = MostSoldTestApi.Run.of(MostSoldTestApi.T0.plus(Duration.ofDays(1)));
        assertThat(run.businessDate()).isEqualTo(LocalDate.of(2026, 12, 14));
        assertThat(run.windowStart()).isEqualTo(Instant.parse("2026-11-13T18:00:00Z"));
        assertThat(run.windowEnd()).isEqualTo(Instant.parse("2026-12-13T18:00:00Z"));
        assertThat(run.computedAt()).isEqualTo(MostSoldTestApi.T0.plus(Duration.ofDays(1)));
        assertThat(run.calculated()).isTrue();
        assertThat(new MostSoldTestApi.Run(null, null, null, null).calculated()).isFalse();
    }

    @Test
    void thePublicCheckerAcceptsZeroToTenCardsAndRefusesEveryDeviation() {
        for (int cards : new int[] {0, 1, 10}) {
            assertThat(MostSoldTestApi.expectPublic(publicBody(cards))).hasSize(cards);
        }
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(publicBody(11))).isInstanceOf(AssertionError.class);
        var extraKey = publicBody(1);
        items(extraKey).getFirst().put("units", 8);
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(extraKey)).as("a leaked units key").isInstanceOf(AssertionError.class);
        var missing = publicBody(1);
        items(missing).getFirst().remove("price");
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(missing)).isInstanceOf(AssertionError.class);
        var badPrice = publicBody(1);
        ((Map<?, ?>) items(badPrice).getFirst().get("price")).remove("saving");
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(badPrice)).isInstanceOf(AssertionError.class);
        var duplicate = publicBody(2);
        items(duplicate).get(1).put("id", "p0");
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(duplicate)).isInstanceOf(AssertionError.class);
        var extraTop = publicBody(1);
        extraTop.put("calculatedAt", null);
        assertThatThrownBy(() -> MostSoldTestApi.expectPublic(extraTop)).isInstanceOf(AssertionError.class);
        var noImage = publicBody(1);
        items(noImage).getFirst().put("image", null);
        assertThat(MostSoldTestApi.expectPublic(noImage)).hasSize(1);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> items(Map<String, Object> body) { return (List<Map<String, Object>>) body.get("items"); }

    @Test
    void theStaffCheckerAcceptsTheContractAndRefusesEveryDeviation() {
        assertThat(MostSoldTestApi.expectStaff(staffBody(8, 7, 7, 1))).hasSize(4);
        var never = new LinkedHashMap<String, Object>();
        never.put("calculatedAt", null);
        never.put("windowStart", null);
        never.put("windowEnd", null);
        never.put("items", List.of());
        assertThat(MostSoldTestApi.expectStaff(never)).isEmpty();

        var partial = staffBody(1);
        partial.put("windowEnd", null);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(partial)).as("a partial null set").isInstanceOf(AssertionError.class);
        var itemsWithoutRun = new LinkedHashMap<>(never);
        itemsWithoutRun.put("items", List.of(entry("p0", 1)));
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(itemsWithoutRun)).isInstanceOf(AssertionError.class);
        var shortWindow = staffBody(1);
        shortWindow.put("windowEnd", "2026-12-11");
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(shortWindow)).as("a span of 29 days").isInstanceOf(AssertionError.class);
        var reversed = staffBody(1);
        reversed.put("windowStart", "2026-12-12");
        reversed.put("windowEnd", "2026-11-13");
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(reversed)).isInstanceOf(AssertionError.class);
        var instants = staffBody(1);
        instants.put("windowStart", "2026-11-12T18:00:00Z");
        instants.put("windowEnd", "2026-12-12T18:00:00Z");
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(instants)).as("C2 windows are dates, not instants")
                .isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(staffBody(1, 2))).as("increasing units").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(staffBody(0))).as("zero units").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(staffBody(-3))).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(staffBody("3"))).as("units as text").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(staffBody(11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1)))
                .as("eleven items").isInstanceOf(AssertionError.class);
        var reordered = staffBody(1);
        var swapped = new LinkedHashMap<String, Object>();
        swapped.put("items", reordered.get("items"));
        swapped.put("calculatedAt", reordered.get("calculatedAt"));
        swapped.put("windowStart", reordered.get("windowStart"));
        swapped.put("windowEnd", reordered.get("windowEnd"));
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(swapped)).as("key order is the contract").isInstanceOf(AssertionError.class);
        var extraItemKey = staffBody(1);
        items(extraItemKey).getFirst().put("orderId", "x");
        assertThatThrownBy(() -> MostSoldTestApi.expectStaff(extraItemKey)).isInstanceOf(AssertionError.class);
    }

    private static MostSoldTestApi driverWithoutApplication() {
        return new MostSoldTestApi(mock(ReportTestApi.Stack.class));
    }

    @Test
    void theRunDriverRefusesAnAsOfBeforeRunAtBeforeTouchingTheApplication() {
        var driver = driverWithoutApplication();
        var early = MostSoldTestApi.T0.minus(Duration.ofMinutes(31)); // 02:59 Dhaka on D
        assertThatThrownBy(() -> driver.runAt(early)).as("02:59 is before run-at").isInstanceOf(AssertionError.class)
                .hasMessageContaining("at or after run-at");
        // a refused asOf is not recorded: the same refusal repeats instead of turning into a "used" refusal
        assertThatThrownBy(() -> driver.runAt(early)).isInstanceOf(AssertionError.class)
                .hasMessageContaining("at or after run-at");
    }

    @Test
    void theRunDriverRefusesARepeatedAsOfEvenAfterAnUnguardedRun() {
        var driver = driverWithoutApplication();
        var once = MostSoldTestApi.at(1);
        // the first attempt is accepted by the guard and only then fails for want of an application
        assertThatThrownBy(() -> driver.runAt(once)).isNotInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> driver.runAt(once)).as("repeat of runAt").isInstanceOf(AssertionError.class)
                .hasMessageContaining("already used");
        assertThatThrownBy(() -> driver.countedRunAt(once)).as("repeat through the counted driver")
                .isInstanceOf(AssertionError.class).hasMessageContaining("already used");
        var raw = MostSoldTestApi.at(2);
        assertThatThrownBy(() -> driver.runIfDueRaw(raw)).isNotInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> driver.runAt(raw)).as("runIfDueRaw records its asOf").isInstanceOf(AssertionError.class)
                .hasMessageContaining("already used");
        assertThatThrownBy(() -> driver.runIfDueRaw(raw)).as("the raw driver never refuses a repeat")
                .isNotInstanceOf(AssertionError.class);
    }

    @Test
    void aHandBuiltThreeOrderStateYieldsTheHandComputedRanking() {
        // Order 1: A 5, B 2. Order 2: B 4, C 1. Order 3: A 2, D 6. Hand sums: A 7, B 6, D 6, C 1.
        var tally = new MostSoldTestApi.Tally().add("A", 5).add("B", 2).add("B", 4).add("C", 1).add("A", 2).add("D", 6)
                .add("E", 0);
        assertThat(tally.units("A")).isEqualTo(7);
        assertThat(tally.units("E")).isZero();
        assertThat(tally.units("missing")).isZero();
        assertThat(tally.ranked()).extracting(Map.Entry::getKey).containsExactly("A", "B", "D", "C");
        assertThat(tally.ranked()).extracting(Map.Entry::getValue).containsExactly(7L, 6L, 6L, 1L);
        assertThat(tally.top(2)).containsExactly("A", "B");
    }
}
