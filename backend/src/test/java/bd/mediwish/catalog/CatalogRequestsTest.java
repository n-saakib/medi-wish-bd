package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 65 U-B8, negative site (owner batch 2): the staff catalog query text is search text, not a typed numeric
 * field, so Bengali digits are passed through exactly as typed. (Prices go through {@code Money.parse} and are covered
 * by {@code MoneyTest}.)
 */
class CatalogRequestsTest {
    @Test
    void aQueryWithBengaliDigitsComesBackUnchanged() {
        String typed = "Napa \u09EB\u09E6\u09E6";

        assertThat(CatalogRequests.query(typed)).isEqualTo(typed).isNotEqualTo("Napa 500");
    }

    @Test
    void anAbsentQueryStaysAbsentAndTheLengthBoundHolds() {
        assertThat(CatalogRequests.query(null)).isNull();
        assertThat(CatalogRequests.query("a".repeat(100))).hasSize(100);
        assertThatThrownBy(() -> CatalogRequests.query("a".repeat(101))).isInstanceOf(InvalidCatalogException.class);
    }
}
