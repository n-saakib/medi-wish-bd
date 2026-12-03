package bd.mediwish.catalog;

import java.util.List;
import java.util.Set;

/**
 * One text row per Product in the catalog exchange schema, and the CSV formula guard. The schema is the import
 * template's ({@link CatalogImportRules#COLUMNS}), so an exported file imports again unchanged.
 */
final class CatalogExportRows {
    static final List<String> HEADERS = CatalogImportRules.COLUMNS;
    /** Zero-based indexes of the free-text columns that the CSV sink guards and the CSV import unguards. */
    static final Set<Integer> TEXT_COLUMNS = CatalogImportRules.TEXT_COLUMNS;
    private static final String GUARDED = "=+-@\t\r\n＝＋－＠'";

    private CatalogExportRows() {}

    static List<String> row(Product product) {
        var fields = product.fields();
        return List.of(product.id().toString(), String.valueOf(product.version()), product.kind().name(),
                text(fields.name()), text(fields.brandName()),
                text(fields.genericName()), text(fields.dosageForm()), text(fields.manufacturer()),
                text(product.category().name()), text(fields.saleUnit()), text(fields.description()),
                String.valueOf(product.requireValidation()), String.valueOf(product.active()),
                money(product.sellingPrice()), money(product.mrp()));
    }

    /** Prefixes one {@code '} when a spreadsheet could read the value as a formula, or it already starts with one. */
    static String guard(String value) {
        if (value.isEmpty() || GUARDED.indexOf(value.charAt(0)) < 0) return value;
        return "'" + value;
    }

    private static String text(String value) { return value == null ? "" : value; }

    private static String money(Money value) { return value == null ? "" : value.toString(); }
}
