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
    void searchTextIsPassedThroughAsTypedUpTo100Characters() {
        for (String typed : new String[] {null, "", "Napa \u09EB\u09E6\u09E6", "a".repeat(100)}) {
            assertThat(CatalogRequests.query(typed)).as("query %s", typed).isEqualTo(typed);
        }
        assertThatThrownBy(() -> CatalogRequests.query("a".repeat(101))).isInstanceOf(InvalidCatalogException.class);
    }

    /**
     * Ticket 65 T4, recorded behaviour (not a typed numeric field): the paging query parameters are read by
     * {@code Integer.parseInt}, which already accepts Bengali digits. They are left as they are (T4 does not widen the
     * typed-field list), and this pins that so a change is deliberate. The links the app builds are always Latin.
     */
    @Test
    void pagingParametersAreReadByIntegerParseIntWhichAlreadyAcceptsBengaliDigits() {
        assertThat(CatalogRequests.page("\u09E7")).isEqualTo(1);
        assertThat(CatalogRequests.size("\u09E8\u09E6")).isEqualTo(20);
        assertThat(CatalogRequests.page("1")).isEqualTo(1);
        assertThatThrownBy(() -> CatalogRequests.size("\u09E6")).isInstanceOf(InvalidCatalogException.class);
    }
}
