package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 65 U-B8: the Discount {@code value} is a typed numeric field. Bengali digits map to 0-9 before both the FLAT
 * money parser and the PERCENTAGE pattern ({@code [1-9][0-9]?}), so a Bengali-digit value behaves exactly like its
 * Latin form, and every other character is still refused.
 */
class DiscountRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String ID = "6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11";

    private static DiscountRequests.DiscountCreate create(String kind, String value) {
        return DiscountRequests.create(JSON.readTree("""
                {"id":"%s","targetType":"PRODUCT","targetId":"%s","kind":"%s","value":"%s","startsOn":"2026-12-21"}
                """.formatted(ID, ID, kind, value)));
    }

    private static DiscountRequests.DiscountUpdate update(String kind, String value) {
        return DiscountRequests.update(JSON.readTree("""
                {"kind":"%s","value":"%s","startsOn":"2026-12-21","version":3}
                """.formatted(kind, value)));
    }

    @Test
    void aBengaliDigitPercentIsAcceptedAsTheLatinValue() {
        assertThat(create("PERCENTAGE", "\u09E7\u09E6").value()).isEqualByComparingTo(new BigDecimal("10"));
        assertThat(create("PERCENTAGE", "\u09EF").value()).isEqualByComparingTo(new BigDecimal("9"));
        assertThat(create("PERCENTAGE", "\u09EF\u09EF").value()).isEqualByComparingTo(new BigDecimal("99"));
        assertThat(update("PERCENTAGE", "\u09E7\u09E6").value()).isEqualByComparingTo(new BigDecimal("10"));
        assertThat(create("PERCENTAGE", "10").value()).isEqualByComparingTo(new BigDecimal("10"));
    }

    @Test
    void aBengaliDigitPercentIsRefusedExactlyWhereTheLatinFormIs() {
        // 0, 100, 1.5, a leading zero and a Bengali letter, each beside its Latin counterpart.
        String[][] pairs = {{"0", "\u09E6"}, {"100", "\u09E7\u09E6\u09E6"}, {"1.5", "\u09E7.\u09EB"},
                {"05", "\u09E6\u09EB"}, {"1a", "\u09E7\u0985"}, {"", ""}};
        for (String[] pair : pairs) {
            assertThatThrownBy(() -> create("PERCENTAGE", pair[0])).as(pair[0]).isInstanceOf(InvalidCatalogException.class);
            assertThatThrownBy(() -> create("PERCENTAGE", pair[1])).as(pair[1]).isInstanceOf(InvalidCatalogException.class);
        }
    }

    @Test
    void aBengaliDigitFlatValueEqualsTheLatinFlatValue() {
        assertThat(create("FLAT", "\u09E7\u09E6\u09EA\u09E6.\u09EB\u09E6").value())
                .isEqualByComparingTo(new BigDecimal("1040.50"));
        assertThat(update("FLAT", "\u09E7\u09E6\u09EA\u09E6.\u09EB\u09E6").value())
                .isEqualByComparingTo(create("FLAT", "1040.50").value());
        // Refused as the Latin 1.005 and 0 are: the money parser's own exception.
        assertThatThrownBy(() -> create("FLAT", "\u09E7.\u09E6\u09E6\u09EB")).isInstanceOf(InvalidMoneyException.class);
        assertThatThrownBy(() -> create("FLAT", "\u09E6")).isInstanceOf(InvalidMoneyException.class);
    }
}
