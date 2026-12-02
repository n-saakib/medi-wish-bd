package bd.mediwish.catalog;

import java.util.List;
import java.util.Set;

/** The fixed catalog exchange schema: header names, one text row per Product and the CSV formula guard. */
final class CatalogExportRows {
    static final List<String> HEADERS = List.of("id", "kind", "name", "brand_name", "generic_name", "dosage_form",
            "manufacturer", "category", "sale_unit", "description", "require_validation", "active", "selling_price",
            "mrp", "version");
    /** Zero-based indexes of the free-text columns that the CSV sink guards. */
    static final Set<Integer> TEXT_COLUMNS = Set.of(2, 3, 4, 5, 6, 7, 8, 9);
    private static final String GUARDED = "=+-@\t\r\n＝＋－＠'";

    private CatalogExportRows() {}

    static List<String> row(Product product) {
        var fields = product.fields();
        return List.of(product.id().toString(), product.kind().name(), text(fields.name()), text(fields.brandName()),
                text(fields.genericName()), text(fields.dosageForm()), text(fields.manufacturer()),
                text(product.category().name()), text(fields.saleUnit()), text(fields.description()),
                String.valueOf(product.requireValidation()), String.valueOf(product.active()),
                money(product.sellingPrice()), money(product.mrp()), String.valueOf(product.version()));
    }

    /** Prefixes one {@code '} when a spreadsheet could read the value as a formula, or it already starts with one. */
    static String guard(String value) {
        if (value.isEmpty() || GUARDED.indexOf(value.charAt(0)) < 0) return value;
        return "'" + value;
    }

    private static String text(String value) { return value == null ? "" : value; }

    private static String money(Money value) { return value == null ? "" : value.toString(); }
}
