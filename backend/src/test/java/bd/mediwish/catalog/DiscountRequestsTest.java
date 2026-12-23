package bd.mediwish.catalog;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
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

    @ParameterizedTest(name = "{0} {1} is {2}")
    @CsvSource({"PERCENTAGE,\u09E7\u09E6,10", "PERCENTAGE,\u09EF,9", "PERCENTAGE,\u09EF\u09EF,99", "PERCENTAGE,10,10",
            "FLAT,\u09E7\u09E6\u09EA\u09E6.\u09EB\u09E6,1040.50"})
    void bengaliDigitValuesAreReadLikeLatinOnes(String kind, String typed, String expected) {
        assertThat(create(kind, typed).value()).isEqualByComparingTo(new BigDecimal(expected));
        assertThat(update(kind, typed).value()).isEqualByComparingTo(new BigDecimal(expected));
    }

    /** 0, 100, 1.5, a leading zero and a Bengali letter beside their Latin counterparts, then empty and FLAT. */
    @ParameterizedTest(name = "{0} {1} is refused")
    @CsvSource({"PERCENTAGE,0,InvalidCatalogException", "PERCENTAGE,\u09E6,InvalidCatalogException",
            "PERCENTAGE,100,InvalidCatalogException", "PERCENTAGE,\u09E7\u09E6\u09E6,InvalidCatalogException",
            "PERCENTAGE,1.5,InvalidCatalogException", "PERCENTAGE,\u09E7.\u09EB,InvalidCatalogException",
            "PERCENTAGE,05,InvalidCatalogException", "PERCENTAGE,\u09E6\u09EB,InvalidCatalogException",
            "PERCENTAGE,1a,InvalidCatalogException", "PERCENTAGE,\u09E7\u0985,InvalidCatalogException",
            "PERCENTAGE,'',InvalidCatalogException",
            "FLAT,\u09E7.\u09E6\u09E6\u09EB,InvalidMoneyException", "FLAT,\u09E6,InvalidMoneyException"})
    void aValueOutsideItsFormatIsRefusedInEitherDigits(String kind, String value, String exception) {
        assertThatThrownBy(() -> create(kind, value))
                .isInstanceOfSatisfying(RuntimeException.class,
                        error -> assertThat(error.getClass().getSimpleName()).isEqualTo(exception));
    }
}
