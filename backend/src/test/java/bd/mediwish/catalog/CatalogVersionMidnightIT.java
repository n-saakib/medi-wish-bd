package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.List;

import static bd.mediwish.catalog.CatalogVersionIT.versionView;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T5 (U1): a Discount reaching its start date needs no write. When the Dhaka business date crosses midnight
 * the version route reports the new {@code businessDate} with the same version, and the offers read includes the
 * Discount, so a cache key holding the date changes exactly then.
 */
@Tag("integration")
class CatalogVersionMidnightIT {
    @Test
    void crossingDhakaMidnightChangesTheBusinessDateAndStartsTomorrowsDiscountWithoutABump() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY.plusDays(1), null);

            var before = versionView(api);
            assertThat(before).containsEntry("businessDate", TODAY.toString());
            assertThat(offers(api)).isEmpty();

            api.today(TODAY.plusDays(1));

            var after = versionView(api);
            assertThat(after).containsEntry("businessDate", TODAY.plusDays(1).toString())
                    .containsEntry("version", before.get("version"))
                    .containsEntry("generation", before.get("generation"));
            assertThat(offers(api)).containsExactly(product.get("id"));
        }
    }

    private static List<Object> offers(DiscountTestApi api) throws Exception {
        return items(ok(api, "/api/discounted-products"), "items").stream().map(card -> card.get("id")).toList();
    }
}
