package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CatalogExportRowsTest {
    private static final UUID ID = UUID.fromString("6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14");
    private static final UUID CATEGORY_ID = UUID.fromString("0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20");

    @Test
    void theColumnsAreFixedAndOnlyTheEightFreeTextOnesAreGuarded() {
        assertThat(CatalogExportRows.HEADERS).containsExactly("id", "version",
                "kind", "name", "brandName", "genericName", "dosageForm", "manufacturer", "category", "saleUnit",
                "description", "requireValidation", "active", "sellingPrice", "mrp", "derived.effectivePrice",
                "derived.discountTargetType", "derived.discountKind", "derived.discountValue",
                "derived.discountSaving");
        assertThat(CatalogExportRows.HEADERS.subList(0, 15)).isEqualTo(CatalogImportRules.COLUMNS);
        assertThat(CatalogExportRows.TEXT_COLUMNS.stream().map(CatalogExportRows.HEADERS::get))
                .containsExactlyInAnyOrder("name", "brandName", "genericName", "dosageForm", "manufacturer",
                        "category", "saleUnit", "description");
    }

    @Test
    void derivedCellsShowThePriceAndTheAppliedDiscount() {
        // 12.50 x 13 % = 1.625, an exact half: HALF_UP gives 1.63 where HALF_EVEN would give 1.62.
        assertThat(CatalogExportRows.derived(price("12.50", null, DiscountTargetType.PRODUCT,
                DiscountKind.PERCENTAGE, "13.00"))).as("percentage")
                .containsExactly("10.87", "PRODUCT", "PERCENTAGE", "13", "1.63");
        assertThat(CatalogExportRows.derived(price("50.00", null, DiscountTargetType.CATEGORY, DiscountKind.FLAT, "5")))
                .as("flat").containsExactly("45.00", "CATEGORY", "FLAT", "5.00", "5.00");
        var undiscounted = PriceCalculator.price(PriceCalculatorTest.PRODUCT, PriceCalculatorTest.CATEGORY,
                Money.parse("80.00"), null, List.of(), PriceCalculatorTest.TODAY);
        assertThat(CatalogExportRows.derived(undiscounted)).as("undiscounted")
                .containsExactly("80.00", "", "", "", "");
        assertThat(CatalogExportRows.derived(null)).as("no price").containsExactly("", "", "", "", "");
    }

    @Test
    void aFullyFilledMedicineMapsToTheExactCellsAndKeepsMoneyScale() {
        var fields = new ProductRules.CatalogFields("Synthetic medicine", "Synthetic brand", "Synthetic compound",
                "Synthetic maker", "Tablet 5 mg", "Strip of 10 tablets", "Line one\nline two", CATEGORY_ID, true, false);
        var product = product(ProductKind.MEDICINE, fields, Money.parse("11.50"), Money.parse("100.00"), 7);
        var price = price("11.50", "100.00", DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10");

        assertThat(CatalogExportRows.row(product, price)).containsExactly(ID.toString(), "7", "MEDICINE",
                "Synthetic medicine", "Synthetic brand", "Synthetic compound", "Tablet 5 mg", "Synthetic maker",
                "Synthetic supplies", "Strip of 10 tablets", "Line one\nline two", "true", "false", "11.50", "100.00",
                "10.35", "PRODUCT", "PERCENTAGE", "10", "1.15");
    }

    @Test
    void anUnpricedEquipmentProductWritesEmptyCellsForNulls() {
        var fields = new ProductRules.CatalogFields("Synthetic gauze", null, null, null, null, "Box", null,
                CATEGORY_ID, false, false);
        var product = product(ProductKind.EQUIPMENT, fields, null, null, 0);

        assertThat(CatalogExportRows.row(product, null)).containsExactly(ID.toString(), "0", "EQUIPMENT",
                "Synthetic gauze", "", "", "", "", "Synthetic supplies", "Box", "", "false", "false", "", "",
                "", "", "", "", "");
    }

    @Test
    void onlyTextStartingWithAFormulaCharacterGainsOneQuote() {
        for (String value : List.of("=1+1", "+1", "-1", "@x", "\tx", "\rx", "\nx", "＝1", "＋1", "－1", "＠x", "'x")) {
            assertThat(CatalogExportRows.guard(value)).as("trigger %s", value).isEqualTo("'" + value);
        }
        for (String value : List.of("a=1", "10-20", "", " =1", "Napa")) {
            assertThat(CatalogExportRows.guard(value)).as("ordinary %s", value).isEqualTo(value);
        }
    }

    private static EffectivePrice price(String selling, String mrp, DiscountTargetType target, DiscountKind kind,
                                        String value) {
        var discount = PriceCalculatorTest.candidate("00000000-0000-4000-8000-000000000001", target, kind, value,
                PriceCalculatorTest.TODAY, null);
        return PriceCalculator.price(PriceCalculatorTest.PRODUCT, PriceCalculatorTest.CATEGORY, Money.parse(selling),
                mrp == null ? null : Money.parse(mrp), List.of(discount), PriceCalculatorTest.TODAY);
    }

    private static Product product(ProductKind kind, ProductRules.CatalogFields fields, Money price, Money mrp,
                                   long version) {
        var product = mock(Product.class);
        var category = mock(Category.class);
        when(category.name()).thenReturn("Synthetic supplies");
        when(product.id()).thenReturn(ID);
        when(product.kind()).thenReturn(kind);
        when(product.fields()).thenReturn(fields);
        when(product.category()).thenReturn(category);
        when(product.requireValidation()).thenReturn(fields.requireValidation());
        when(product.active()).thenReturn(fields.active());
        when(product.sellingPrice()).thenReturn(price);
        when(product.mrp()).thenReturn(mrp);
        when(product.version()).thenReturn(version);
        return product;
    }
}
