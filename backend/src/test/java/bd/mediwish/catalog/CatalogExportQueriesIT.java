package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.Environment;

import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.id;
import static bd.mediwish.catalog.CatalogExportIT.ids;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * T7 Q-1…Q-3: statement counts, recorded size and time, and the production JDBC timeout for 5,000 Products. Ticket
 * 22.01 measures them on priced Products with a Product and a Category Discount present, so every batch really runs
 * its one candidate-Discount query (E8).
 */
@Tag("integration")
class CatalogExportQueriesIT {
    private static final String NAMES = "'Bulk product ' || lpad(n::text, 5, '0')";

    /** Q-1 (Ticket 22.01): at most one more statement per batch; 18 + 9 extra batches = 27, and under 50 in all. */
    @Test
    void statementCountGrowsOnlyPerBatchNotPerRow() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            UUID small = id(api.category(admin, "Five hundred category"));
            UUID large = id(api.category(admin, "Remaining category"));
            CatalogExportIT.insertPricedProducts(api, small, 500, NAMES, "10.00");
            CatalogExportIT.insertPricedProducts(api, large, 4_500, NAMES, "20.00");
            discounts(api, admin, small, large);
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            api.download(admin, EXPORT + "?format=csv&categoryId=" + small);

            statistics.clear();
            var smallFile = api.download(admin, EXPORT + "?format=csv&categoryId=" + small);
            long smallCount = statistics.getPrepareStatementCount();
            statistics.clear();
            var largeFile = api.download(admin, EXPORT + "?format=csv");
            long largeCount = statistics.getPrepareStatementCount();

            var smallRows = parse("csv", smallFile.body());
            var largeRows = parse("csv", largeFile.body());
            assertThat(ids(smallRows)).hasSize(500);
            assertThat(ids(largeRows)).hasSize(5_000);
            // Positive control: the files really are priced and discounted.
            assertThat(smallRows.subList(1, smallRows.size())).allSatisfy(row ->
                    assertThat(row.subList(CatalogExportIT.DERIVED, 20))
                            .containsExactly("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00"));
            assertThat(largeRows).anySatisfy(row -> assertThat(row.subList(CatalogExportIT.DERIVED, 20))
                    .containsExactly("19.00", "PRODUCT", "FLAT", "1.00", "1.00"));
            System.out.printf("Catalog export statements (priced, discounted): rows500=%d rows5000=%d%n",
                    smallCount, largeCount);
            assertThat(smallCount).isPositive();
            assertThat(largeCount - smallCount).isLessThanOrEqualTo(27L);
            assertThat(largeCount).isLessThan(50L);
        }
    }

    /** Q-2 and Q-3 (Ticket 22.01): 5,000 priced Products with Discounts, both formats, recorded time and size. */
    @Test
    void fiveThousandProductsExportInBothFormatsUnderTheProductionSocketTimeout() throws Exception {
        // CatalogExportIT.start() keeps socketTimeout=3, the production application.yaml value.
        try (var api = CatalogExportIT.start()) {
            assertThat(api.application().bean(Environment.class).getRequiredProperty("spring.datasource.url"))
                    .containsPattern("[?&]socketTimeout=3(&|$)");
            var admin = api.actor("ADMIN");
            UUID discounted = id(api.category(admin, "Measured category"));
            UUID plain = id(api.category(admin, "Measured plain category"));
            CatalogExportIT.insertPricedProducts(api, discounted, 2_500, NAMES, "10.00");
            CatalogExportIT.insertPricedProducts(api, plain, 2_500, NAMES, "20.00");
            discounts(api, admin, discounted, plain);
            api.database().update("ANALYZE products");
            api.download(admin, EXPORT + "?format=csv&q=no-such-product");
            for (String format : List.of("csv", "xlsx")) {
                long started = System.nanoTime();
                var file = api.download(admin, EXPORT + "?format=" + format);
                long millis = (System.nanoTime() - started) / 1_000_000;
                assertThat(file.statusCode()).isEqualTo(200);
                assertThat(ids(parse(format, file.body()))).hasSize(5_000).doesNotHaveDuplicates();
                System.out.printf("Catalog export 5000 priced products: format=%s millis=%d bytes=%d%n",
                        format, millis, file.body().length);
            }
        }
    }

    /** A Category 10 % Discount on {@code category} and a Product flat 1.00 Discount on one Product of {@code other}. */
    private static void discounts(CatalogTestApi api, CatalogTestApi.Actor admin, UUID category, UUID other)
            throws Exception {
        CatalogExportDerivedIT.discount(api, admin, "CATEGORY", category, "PERCENTAGE", "10", DiscountTestApi.TODAY);
        UUID product = api.database().query("SELECT id FROM products WHERE category_id = ? ORDER BY id LIMIT 1",
                row -> row.getObject(1, UUID.class), other).getFirst();
        CatalogExportDerivedIT.discount(api, admin, "PRODUCT", product, "FLAT", "1.00", DiscountTestApi.TODAY);
    }
}
