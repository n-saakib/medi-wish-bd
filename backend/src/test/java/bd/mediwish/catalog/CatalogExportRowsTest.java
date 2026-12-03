package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CatalogExportRowsTest {
    private static final UUID ID = UUID.fromString("6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14");
    private static final UUID CATEGORY_ID = UUID.fromString("0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20");

    @Test
    void headersAreTheFifteenImportTemplateColumnsInOrder() {
        assertThat(CatalogExportRows.HEADERS).isEqualTo(CatalogImportRules.COLUMNS).containsExactly("id", "version",
                "kind", "name", "brandName", "genericName", "dosageForm", "manufacturer", "category", "saleUnit",
                "description", "requireValidation", "active", "sellingPrice", "mrp");
    }

    @Test
    void aFullyFilledMedicineMapsToTheExactCellsAndKeepsMoneyScale() {
        var fields = new ProductRules.CatalogFields("Synthetic medicine", "Synthetic brand", "Synthetic compound",
                "Synthetic maker", "Tablet 5 mg", "Strip of 10 tablets", "Line one\nline two", CATEGORY_ID, true, true);
        var product = product(ProductKind.MEDICINE, fields, Money.parse("11.50"), Money.parse("100.00"), 7);

        assertThat(CatalogExportRows.row(product)).containsExactly(ID.toString(), "7", "MEDICINE",
                "Synthetic medicine", "Synthetic brand", "Synthetic compound", "Tablet 5 mg", "Synthetic maker",
                "Synthetic supplies", "Strip of 10 tablets", "Line one\nline two", "true", "true", "11.50", "100.00");
    }

    @Test
    void anUnpricedEquipmentProductWritesEmptyCellsForNulls() {
        var fields = new ProductRules.CatalogFields("Synthetic gauze", null, null, null, null, "Box", null,
                CATEGORY_ID, false, false);
        var product = product(ProductKind.EQUIPMENT, fields, null, null, 0);

        assertThat(CatalogExportRows.row(product)).containsExactly(ID.toString(), "0", "EQUIPMENT",
                "Synthetic gauze", "", "", "", "", "Synthetic supplies", "Box", "", "false", "false", "", "");
    }

    @ParameterizedTest
    @ValueSource(strings = {"=1+1", "+1", "-1", "@x", "\tx", "\rx", "\nx", "＝1", "＋1", "－1", "＠x", "'x"})
    void aFormulaTriggerGainsExactlyOneQuote(String value) {
        assertThat(CatalogExportRows.guard(value)).isEqualTo("'" + value);
    }

    @ParameterizedTest
    @ValueSource(strings = {"a=1", "10-20", "", " =1", "Napa"})
    void ordinaryTextIsUnchanged(String value) {
        assertThat(CatalogExportRows.guard(value)).isEqualTo(value);
    }

    @Test
    void onlyTheEightFreeTextColumnsAreGuarded() {
        assertThat(CatalogExportRows.TEXT_COLUMNS.stream().map(CatalogExportRows.HEADERS::get))
                .containsExactlyInAnyOrder("name", "brandName", "genericName", "dosageForm", "manufacturer",
                        "category", "saleUnit", "description");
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
