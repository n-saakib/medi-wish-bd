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

/** T7 Q-1…Q-3: statement counts, recorded size and time, and the production JDBC timeout for 5,000 Products. */
@Tag("integration")
class CatalogExportQueriesIT {
    @Test
    void statementCountGrowsOnlyPerBatchNotPerRow() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            UUID small = id(api.category(admin, "Five hundred category"));
            UUID large = id(api.category(admin, "Remaining category"));
            CatalogExportIT.insertProducts(api, small, 500);
            CatalogExportIT.insertProducts(api, large, 4_500);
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

            assertThat(ids(parse("csv", smallFile.body()))).hasSize(500);
            assertThat(ids(parse("csv", largeFile.body()))).hasSize(5_000);
            System.out.printf("Catalog export statements: rows500=%d rows5000=%d%n", smallCount, largeCount);
            assertThat(smallCount).isPositive();
            assertThat(largeCount - smallCount).isLessThanOrEqualTo(18L);
            assertThat(largeCount).isLessThan(40L);
        }
    }

    @Test
    void fiveThousandProductsExportInBothFormatsUnderTheProductionSocketTimeout() throws Exception {
        // CatalogTestApi.start() keeps socketTimeout=3, the production application.yaml value.
        try (var api = CatalogTestApi.start()) {
            assertThat(api.application().bean(Environment.class).getRequiredProperty("spring.datasource.url"))
                    .containsPattern("[?&]socketTimeout=3(&|$)");
            var admin = api.actor("ADMIN");
            CatalogExportIT.insertProducts(api, id(api.category(admin, "Measured category")), 5_000);
            api.database().update("ANALYZE products");
            api.download(admin, EXPORT + "?format=csv&q=no-such-product");
            for (String format : List.of("csv", "xlsx")) {
                long started = System.nanoTime();
                var file = api.download(admin, EXPORT + "?format=" + format);
                long millis = (System.nanoTime() - started) / 1_000_000;
                assertThat(file.statusCode()).isEqualTo(200);
                assertThat(ids(parse(format, file.body()))).hasSize(5_000).doesNotHaveDuplicates();
                System.out.printf("Catalog export 5000 products: format=%s millis=%d bytes=%d%n",
                        format, millis, file.body().length);
            }
        }
    }
}
