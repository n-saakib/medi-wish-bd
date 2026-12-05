package bd.mediwish.catalog;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

/**
 * One text row per Product in the catalog exchange schema, and the CSV formula guard. The schema is the import
 * template's 15 stored columns ({@link CatalogImportRules#COLUMNS}) followed by the five derived columns
 * ({@link CatalogImportRules#DERIVED_COLUMNS}), which the import accepts but never reads into a price, so an exported
 * file imports again unchanged.
 */
final class CatalogExportRows {
    static final List<String> HEADERS =
            Stream.concat(CatalogImportRules.COLUMNS.stream(), CatalogImportRules.DERIVED_COLUMNS.stream()).toList();
    /** Zero-based indexes of the free-text columns that the CSV sink guards and the CSV import unguards. */
    static final Set<Integer> TEXT_COLUMNS = CatalogImportRules.TEXT_COLUMNS;
    private static final String GUARDED = "=+-@\t\r\n＝＋－＠'";

    private CatalogExportRows() {}

    /** The stored columns, then the derived ones; {@code price} is the Product's effective price, null if unpriced. */
    static List<String> row(Product product, EffectivePrice price) {
        var fields = product.fields();
        var row = new ArrayList<>(List.of(product.id().toString(), String.valueOf(product.version()),
                product.kind().name(), text(fields.name()), text(fields.brandName()),
                text(fields.genericName()), text(fields.dosageForm()), text(fields.manufacturer()),
                text(product.category().name()), text(fields.saleUnit()), text(fields.description()),
                String.valueOf(product.requireValidation()), String.valueOf(product.active()),
                money(product.sellingPrice()), money(product.mrp())));
        row.addAll(derived(price));
        return List.copyOf(row);
    }

    /**
     * The five derived cells: the effective price and the applied Discount's target type, kind, value and saving, as
     * the staff Product list shows them ({@link AppliedDiscount#value}); empty strings where the list shows null,
     * including for a null price. The import compares derived cells with these values.
     */
    static List<String> derived(EffectivePrice price) {
        if (price == null) return List.of("", "", "", "", "");
        if (price.discountId() == null) return List.of(price.price().toString(), "", "", "", "");
        // Not AppliedDiscount.of: the target name is not a derived cell, and reading it could load a Category.
        return List.of(price.price().toString(), price.discountTarget().name(), price.discountKind().name(),
                AppliedDiscount.value(price), price.saving().toPlainString());
    }

    /** Prefixes one {@code '} when a spreadsheet could read the value as a formula, or it already starts with one. */
    static String guard(String value) {
        if (value.isEmpty() || GUARDED.indexOf(value.charAt(0)) < 0) return value;
        return "'" + value;
    }

    private static String text(String value) { return value == null ? "" : value; }

    private static String money(Money value) { return value == null ? "" : value.toString(); }
}
