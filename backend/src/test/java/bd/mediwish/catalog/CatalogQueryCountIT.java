package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static bd.mediwish.catalog.CatalogVersionIT.VERSION;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T7: records the backend statement count of the version read and of the four cached public reads on the
 * synthetic ~500-Product catalog, cold and with a {@code cv} key. No latency SLA is set here (Q23/Ticket 59); the
 * assertions only pin that the version read is one statement and that {@code cv} adds no query.
 */
@Tag("integration")
class CatalogQueryCountIT {
    @Test
    void theVersionReadIsOneStatementAndTheCvKeyAddsNoQueryToTheFourReads() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var catalog = SearchCatalogFixture.seedCatalog(api, admin);
            var category = catalog.category();
            var product = catalog.probes().values().iterator().next();
            image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), "Front");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "5", TODAY, null);
            Statistics statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                    .getStatistics();
            statistics.setStatisticsEnabled(true);

            var paths = new LinkedHashMap<String, String>();
            paths.put("version", VERSION);
            paths.put("categories", "/api/categories");
            paths.put("categoryPage", "/api/categories/" + category.get("id") + "/products?page=0");
            paths.put("details", "/api/products/" + product.get("id"));
            paths.put("discounted", "/api/discounted-products");
            for (String path : paths.values()) ok(api, path); // warm the application, not a cache

            var view = ok(api, VERSION);
            String cv = view.get("generation") + "." + view.get("version") + "." + view.get("businessDate");
            Map<String, Long> plain = new LinkedHashMap<>(), keyed = new LinkedHashMap<>();
            for (var entry : paths.entrySet()) {
                plain.put(entry.getKey(), statements(api, statistics, entry.getValue()));
                String path = entry.getValue();
                keyed.put(entry.getKey(), statements(api, statistics,
                        path + (path.contains("?") ? "&" : "?") + "cv=" + cv));
            }

            assertThat(plain.get("version")).as("the version read is one statement").isOne();
            assertThat(plain).allSatisfy((name, count) -> assertThat(count).as(name).isPositive());
            assertThat(keyed).as("cv changes no query").isEqualTo(plain);
            System.out.printf("T20 SQL counts (500 Products): %s%n", plain);
        }
    }

    private static long statements(DiscountTestApi api, Statistics statistics, String path) throws Exception {
        statistics.clear();
        ok(api, path);
        return statistics.getPrepareStatementCount();
    }
}
