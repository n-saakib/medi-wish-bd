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

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-15 (AC3, AC4; D7) on real PostgreSQL 18: the cut at ten, the tie order, the read-time listed filter
 * and its back-fill. The schema holds one fixed set of thirteen Products (units 13, 12, 11, 10, 10, 8, 7, 7, 5, 4, 3, 2,
 * 1) so no other fixture competes for the ten places; the method order is a, b, d, c because c creates Products. Written
 * test-first.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("E2E-49-15 top ten, ties, inactive Products and the read-time filter (@cross-14-49)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldTopNIT {
    private static final int[] UNITS = {13, 12, 11, 10, 10, 8, 7, 7, 5, 4, 3, 2, 1};

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private final List<String> products = new ArrayList<>();
    private final MostSoldTestApi.Tally tally = new MostSoldTestApi.Tally();

    @BeforeAll
    void seed() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        customer = stack.notifications().customer(false).actor();
        for (int i = 0; i < UNITS.length; i++) {
            String product = most.plain("Strip of 10", (31 + i) + ".00");
            products.add(product);
            most.paid(customer, placed(i), item(product, UNITS[i]));
            tally.add(product, UNITS[i]);
        }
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

    private static List<String> without(List<String> ranked, String product) {
        var rest = new ArrayList<>(ranked);
        rest.remove(product);
        return rest;
    }

    private void assertLists(List<String> expected) throws Exception {
        assertThat(MostSoldTestApi.ids(most.publicRead())).containsExactlyElementsOf(expected);
        assertThat(MostSoldTestApi.productIds(most.staffItems())).containsExactlyElementsOf(expected);
        most.assertParity();
    }

    @Test
    @Order(1)
    @DisplayName("E2E-49-15a thirteen qualifying Products give exactly ten items, the lowest three cut")
    void thirteenProductsAreCutAtTen() throws Exception {
        most.runAt(at(1));

        assertThat(most.ranking()).hasSize(13);
        var top = tally.top(10);
        assertThat(top).hasSize(10);
        assertLists(top);
        assertThat(MostSoldTestApi.units(most.staffItems())).containsExactly(13L, 12L, 11L, 10L, 10L, 8L, 7L, 7L, 5L, 4L);
        assertThat(MostSoldTestApi.ids(most.publicRead())).doesNotContain(products.get(10), products.get(11), products.get(12));
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-15b a deactivated Product leaves at once, rank 11 back-fills, reactivation restores the stored rank")
    void deactivationBackFillsAndReactivationRestores() throws Exception {
        var top = tally.top(10);
        String third = products.get(2);
        var runBefore = most.runRow();

        most.deactivate(third);
        var expectedWhileInactive = new ArrayList<>(without(tally.ranked().stream().map(Map.Entry::getKey).toList(), third));
        assertLists(expectedWhileInactive.subList(0, 10));
        assertThat(MostSoldTestApi.ids(most.publicRead())).contains(products.get(10)).doesNotContain(third);
        assertThat(most.stored(third)).as("still stored").isEqualTo(11);

        most.reactivate(third);
        assertLists(top);
        assertThat(most.runRow()).as("no run was needed").isEqualTo(runBefore);
    }

    @Test
    @Order(3)
    @DisplayName("E2E-49-15d the two tie pairs are stable across three reruns and identical in both reads")
    void tiesAreStableAcrossReruns() throws Exception {
        var top = tally.top(10);
        for (int k = 2; k <= 4; k++) {
            most.runAt(at(k));
            assertLists(top);
            assertThat(most.ranking()).hasSize(13);
        }
        // the equal pairs read in ascending product id order
        var units = MostSoldTestApi.units(most.staffItems());
        var ids = MostSoldTestApi.productIds(most.staffItems());
        assertThat(units.get(3)).isEqualTo(units.get(4));
        assertThat(ids.get(3).toString()).isLessThan(ids.get(4).toString());
        assertThat(units.get(6)).isEqualTo(units.get(7));
        assertThat(ids.get(6).toString()).isLessThan(ids.get(7).toString());
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-15c an unpriced Product is excluded; a Product of an inactive Category stays listed and ranked")
    void theListedFilterAtReadTime() throws Exception {
        // an unpriced Product with 9 units (it would rank sixth if listed): reachable only as an inactive row
        String unpriced = most.plain("Pack of 20", "67.00");
        most.paid(customer, placed(13), item(unpriced, 9));
        // a Product with 20 units whose Category is deactivated after its Order
        var admin = stack.admin();
        var shelf = PublicCatalogIT.category(api, admin, "Most Sold inactive shelf " + PublicCatalogIT.token());
        var inShelf = PublicCatalogIT.listed(api, admin, "EQUIPMENT", DiscountTestApi.id(shelf),
                Map.of("name", "Most Sold shelf item " + PublicCatalogIT.token(), "saleUnit", "Strip of 10"), "29.00");
        String stranded = (String) inShelf.get("id");
        most.paid(customer, placed(14), item(stranded, 20));

        assertThat(api.database().update("UPDATE products SET active = false, selling_price = NULL WHERE id = ?::uuid",
                unpriced)).isOne();
        PublicCatalogIT.categoryActive(api, admin, shelf, false);
        most.runAt(at(5));

        assertThat(most.stored(unpriced)).as("stored with its units").isEqualTo(9);
        assertThat(most.stored(stranded)).isEqualTo(20);
        var expected = new ArrayList<String>();
        expected.add(stranded);
        expected.addAll(tally.top(9));
        assertThat(MostSoldTestApi.ids(most.publicRead())).as("rank 1 is the inactive Category's Product; the old rank 10 drops out")
                .containsExactlyElementsOf(expected).doesNotContain(unpriced);
        assertThat(MostSoldTestApi.productIds(most.staffItems())).containsExactlyElementsOf(expected);
        assertThat(MostSoldTestApi.ids(most.publicRead())).doesNotContain(products.get(9));
        most.assertParity();
    }
}
