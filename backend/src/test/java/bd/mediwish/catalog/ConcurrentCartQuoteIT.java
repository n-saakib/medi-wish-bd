package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.cart;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCartQuoteIT.post;
import static bd.mediwish.catalog.PublicCartQuoteIT.quote;
import static bd.mediwish.catalog.PublicCartQuoteIT.quoted;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 23 T6 C-1: one cart quote reads one consistent snapshot (REPEATABLE_READ), over real HTTP and PostgreSQL.
 * It reuses the explicit, non-scanned {@code @Primary} {@link ConcurrentDiscountIT.PausedPrices}, which pauses inside
 * {@code CurrentPrices.forProducts(Collection, LocalDate)} (the overload the cart service calls) after the Product
 * read; while paused, one raw JDBC transaction commits a new selling price and a new Discount percent. No sleeps.
 *
 * <p>Written test-first. Before T4 wires the route, the case fails on its first quote: an anonymous {@code POST}
 * without a CSRF token answers {@code 403 ACCESS_DENIED} from the CSRF filter (not {@code 401}), and a {@code GET}
 * answers {@code 401 AUTHENTICATION_REQUIRED}.
 */
@Tag("integration")
@Tag("regression")
class ConcurrentCartQuoteIT {
    @Test
    void aQuoteSpanningAnAtomicPriceAndDiscountCommitKeepsOneCompleteSnapshot() throws Exception {
        try (var api = DiscountTestApi.start(15, ConcurrentDiscountIT.PausedPriceConfiguration.class);
             var executor = Executors.newSingleThreadExecutor()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var discount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            var body = cart(List.of(line(product.get("id"), 3)));
            var before = quote(api, body);
            assertOldTuple(before);

            var gate = api.application().bean(ConcurrentDiscountIT.PausedPrices.class).pauseNextRead();
            var reading = executor.submit(() -> post(api, body));
            try {
                assertThat(gate.productLoaded.await(7, TimeUnit.SECONDS)).as("quote reached price materialization")
                        .isTrue();
                // One committed state changes both inputs. READ COMMITTED would price the old 100.00 Product with
                // the new 40 % Discount and return 60.00 (line 180.00), a value neither state can produce.
                try (Connection writer = api.database().connect()) {
                    writer.setAutoCommit(false);
                    try (var statement = writer.prepareStatement(
                            "UPDATE products SET selling_price = 200.00, version = version + 1 WHERE id = ?")) {
                        statement.setObject(1, id(product));
                        assertThat(statement.executeUpdate()).isOne();
                    }
                    try (var statement = writer.prepareStatement(
                            "UPDATE discounts SET percent = ?, version = version + 1 WHERE id = ?")) {
                        statement.setInt(1, 40);
                        statement.setObject(2, id(discount));
                        assertThat(statement.executeUpdate()).isOne();
                    }
                    writer.commit();
                }
            } finally {
                gate.continueRead.countDown();
            }

            var old = quoted(reading.get(12, TimeUnit.SECONDS));
            assertOldTuple(old);
            assertThat(old).isEqualTo(before);

            var fresh = quote(api, body);
            var line = items(fresh, "lines").getFirst();
            assertThat(object(line.get("price"))).containsEntry("sellingPrice", "200.00")
                    .containsEntry("price", "120.00").containsEntry("saving", "80.00")
                    .containsEntry("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "40"));
            assertThat(line).containsEntry("lineTotal", "360.00").containsEntry("lineSaving", "240.00");
            assertThat(object(fresh.get("summary"))).containsEntry("items", "360.00").containsEntry("saving", "240.00");
        }
    }

    /** The complete old tuple: 100.00 with 10 % is 90.00 per unit, 270.00 for three. */
    private static void assertOldTuple(Map<String, Object> quote) {
        var line = items(quote, "lines").getFirst();
        assertThat(object(line.get("price"))).containsEntry("sellingPrice", "100.00")
                .containsEntry("price", "90.00").containsEntry("saving", "10.00")
                .containsEntry("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "10"));
        assertThat(line).containsEntry("lineTotal", "270.00").containsEntry("lineSaving", "30.00");
        assertThat(object(quote.get("summary"))).containsEntry("items", "270.00").containsEntry("saving", "30.00");
    }
}
