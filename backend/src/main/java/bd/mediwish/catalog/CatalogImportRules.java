package bd.mediwish.catalog;

import bd.mediwish.catalog.CatalogImportReport.Problem;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Pure import rules: header mapping, row parsing and the evaluation of one row against its stored Product.
 * Every catalog, pricing and activation rule comes from {@link ProductRules} and {@link Money}; this class only
 * decides blankness, cell formats, formulas and how a refusal maps to a column and a problem code.
 */
final class CatalogImportRules {
    static final int MAX_ROWS = 1000;
    /** The template columns, in template order; problems within a row are listed in this order. */
    static final List<String> COLUMNS = List.of("id", "version", "kind", "name", "brandName", "genericName",
            "dosageForm", "manufacturer", "category", "saleUnit", "description", "requireValidation", "active",
            "sellingPrice", "mrp");
    static final int ID = 0, VERSION = 1, KIND = 2, NAME = 3, BRAND = 4, GENERIC = 5, DOSAGE = 6,
            MANUFACTURER = 7, CATEGORY = 8, SALE_UNIT = 9, DESCRIPTION = 10, REQUIRE_VALIDATION = 11, ACTIVE = 12,
            PRICE = 13, MRP = 14;
    /** The free-text columns: a CSV export prefixes one {@code '} to guard them, and a CSV import removes it. */
    static final Set<Integer> TEXT_COLUMNS = Set.of(NAME, BRAND, GENERIC, DOSAGE, MANUFACTURER, CATEGORY,
            SALE_UNIT, DESCRIPTION);
    /**
     * The export's derived columns (Ticket 22.01 P1). A file may carry any of them; the import never reads them
     * into a price, field or Discount, and only counts rows whose derived cells differ from today's derived values
     * ({@link #derivedChanged}).
     */
    static final List<String> DERIVED_COLUMNS = List.of("derived.effectivePrice", "derived.discountTargetType",
            "derived.discountKind", "derived.discountValue", "derived.discountSaving");
    /** Positions in {@link #DERIVED_COLUMNS} of the derived columns compared as numbers; the others are enum names. */
    private static final Set<Integer> DERIVED_NUMBERS = Set.of(DERIVED_COLUMNS.indexOf("derived.effectivePrice"),
            DERIVED_COLUMNS.indexOf("derived.discountValue"), DERIVED_COLUMNS.indexOf("derived.discountSaving"));
    /**
     * Longer derived number text is counted as differing without being parsed: every value the export writes is far
     * shorter, and parsing a huge digit string costs time that grows faster than its length.
     */
    private static final int MAX_DERIVED_NUMBER = 32;
    private static final Pattern UUID_TEXT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern VERSION_TEXT = Pattern.compile("[0-9]{1,18}");
    private static final UUID PLACEHOLDER_CATEGORY = new UUID(0, 0);
    private static final int MAX_VALIDATION_ROUNDS = 10;

    private CatalogImportRules() {}

    enum Outcome { CREATE, UPDATE, UNCHANGED, PROBLEM }

    /**
     * One data row: its sheet row number and its cells in template column order, stripped, blank as null. {@code
     * derived} holds the row's derived cells in {@link #DERIVED_COLUMNS} order, null where the header lacks the
     * column; {@link #evaluate} never reads them.
     */
    record RowInput(int row, List<ImportSheet.Cell> cells, List<ImportSheet.Cell> derived) {
        RowInput {
            cells = List.copyOf(cells);
            if (derived.size() != DERIVED_COLUMNS.size()) throw new IllegalArgumentException("derived");
            derived = Collections.unmodifiableList(new ArrayList<>(derived));
        }

        ImportSheet.Cell cell(int column) { return cells.get(column); }
        String text(int column) { return cells.get(column).text(); }
    }

    /**
     * The evaluation of one row. {@code pricing} is true when the row sets the price to ({@code price},
     * {@code mrp}); {@code fields} are the validated catalog fields with the row's own {@code active} value.
     */
    record RowOutcome(Outcome outcome, UUID id, ProductKind kind, Long version, ProductRules.CatalogFields fields,
                      boolean pricing, Money price, Money mrp, List<Problem> problems, boolean priceCellIgnored) {}

    /**
     * Maps each template column, and each derived column the file has, to its position in the file, or refuses the
     * header. Every template column must be present; derived columns are optional. Each column appears at most once.
     */
    static Map<String, Integer> columns(List<ImportSheet.Cell> header) {
        int width = header.size();
        while (width > 0 && header.get(width - 1).blank()) width--;
        var byLowerName = new HashMap<String, String>();
        for (String column : COLUMNS) byLowerName.put(column.toLowerCase(Locale.ROOT), column);
        for (String column : DERIVED_COLUMNS) byLowerName.put(column.toLowerCase(Locale.ROOT), column);
        var positions = new HashMap<String, Integer>();
        for (int i = 0; i < width; i++) {
            var cell = header.get(i);
            String column = cell.formula() || cell.error() || cell.text() == null ? null
                    : byLowerName.get(cell.text().strip().toLowerCase(Locale.ROOT));
            if (column == null || positions.put(column, i) != null) throw new ImportColumnsInvalidException();
        }
        if (!positions.keySet().containsAll(COLUMNS)) throw new ImportColumnsInvalidException();
        return Map.copyOf(positions);
    }

    /** {@link #parse(ImportSheet, boolean)} for a sheet whose text is taken as it is (XLSX). */
    static List<RowInput> parse(ImportSheet sheet) {
        return parse(sheet, false);
    }

    /**
     * Header check, row count and per-row cells in template order. Row 0 of the sheet is the header. When
     * {@code csv}, one leading {@code '} is removed from each text column, reversing the export's formula guard;
     * the formula check of {@link #evaluate} then sees the value the export started from.
     */
    static List<RowInput> parse(ImportSheet sheet, boolean csv) {
        if (sheet.rows().isEmpty()) throw new InvalidImportFileException();
        var positions = columns(sheet.rows().getFirst());
        int[] position = COLUMNS.stream().mapToInt(positions::get).toArray();
        var derivedPosition = DERIVED_COLUMNS.stream().map(positions::get).toList();
        var used = Set.copyOf(positions.values());
        int dataRows = sheet.rows().size() - 1;
        if (dataRows == 0) throw new InvalidImportFileException();
        if (dataRows > MAX_ROWS) throw new ImportTooManyRowsException();
        var inputs = new ArrayList<RowInput>(dataRows);
        for (int r = 1; r < sheet.rows().size(); r++) {
            var cells = sheet.rows().get(r);
            for (int i = 0; i < cells.size(); i++) {
                // A value under no template header is an extra column, whether hidden or not.
                if (!used.contains(i) && !cells.get(i).blank()) throw new ImportColumnsInvalidException();
            }
            var ordered = new ArrayList<ImportSheet.Cell>(COLUMNS.size());
            for (int column = 0; column < position.length; column++) {
                int p = position[column];
                var cell = p < cells.size() ? normalize(cells.get(p)) : ImportSheet.Cell.MISSING;
                ordered.add(csv && TEXT_COLUMNS.contains(column) ? unguard(cell) : cell);
            }
            // Derived cells are not text columns: the export never guards them, so the import never unguards them.
            var derived = new ArrayList<ImportSheet.Cell>(DERIVED_COLUMNS.size());
            for (Integer p : derivedPosition) {
                derived.add(p == null ? null : p < cells.size() ? normalize(cells.get(p)) : ImportSheet.Cell.MISSING);
            }
            inputs.add(new RowInput(sheet.rowNumbers().get(r), ordered, derived));
        }
        return inputs;
    }

    private static ImportSheet.Cell normalize(ImportSheet.Cell cell) {
        if (cell.formula() || cell.error() || cell.text() == null) return cell;
        String text = cell.text().strip();
        return text.isEmpty() ? ImportSheet.Cell.MISSING : ImportSheet.Cell.text(text);
    }

    private static ImportSheet.Cell unguard(ImportSheet.Cell cell) {
        if (cell.text() == null || !cell.text().startsWith("'")) return cell;
        String text = cell.text().substring(1);
        return text.isBlank() ? ImportSheet.Cell.MISSING : ImportSheet.Cell.text(text);
    }

    /**
     * Evaluates one row. {@code stored} is the Product named by the row's id, or null. {@code earlierIds} holds
     * the ids of earlier rows (the caller adds this row's id afterwards). {@code admin} is whether the actor may
     * set prices; for anyone else the price cells are never read beyond counting an ignored change.
     */
    static RowOutcome evaluate(RowInput input, Product stored, Map<String, UUID> activeCategoriesByLowerName,
                               boolean admin, Set<UUID> earlierIds) {
        var problems = new Problems(input);
        for (int column = 0; column < COLUMNS.size(); column++) {
            if (!admin && (column == PRICE || column == MRP)) continue;
            var cell = input.cell(column);
            if (cell.formula()) problems.add(column, "FORMULA");
            else if (cell.error()) problems.add(column, "INVALID");
            else if (column != PRICE && column != MRP && column != VERSION && formulaLike(cell.text())) {
                problems.add(column, "FORMULA");
            }
        }
        boolean update = !input.cell(ID).blank();
        UUID id = null;
        if (update && !problems.has(ID)) {
            id = productId(input.text(ID));
            if (id == null) problems.add(ID, "INVALID");
            else {
                if (earlierIds.contains(id)) problems.add(ID, "DUPLICATE_ID");
                else if (stored == null) problems.add(ID, "UNKNOWN_PRODUCT");
            }
        }
        if (stored != null && (id == null || !stored.id().equals(id))) stored = null;

        Long version = null;
        if (!update && !input.cell(VERSION).blank()) problems.add(VERSION, "INVALID");
        else if (update && input.cell(VERSION).blank()) problems.add(VERSION, "REQUIRED");
        else if (update && !problems.has(VERSION)) {
            if (VERSION_TEXT.matcher(input.text(VERSION)).matches()) version = Long.parseLong(input.text(VERSION));
            else problems.add(VERSION, "INVALID");
        }

        ProductKind kind = null;
        if (input.cell(KIND).blank()) problems.add(KIND, "REQUIRED");
        else if (!problems.has(KIND)) {
            kind = switch (input.text(KIND).toUpperCase(Locale.ROOT)) {
                case "MEDICINE" -> ProductKind.MEDICINE;
                case "EQUIPMENT" -> ProductKind.EQUIPMENT;
                default -> null;
            };
            if (kind == null) problems.add(KIND, "INVALID");
            else if (stored != null && stored.kind() != kind) problems.add(KIND, "KIND_MISMATCH");
        }
        ProductKind checkedKind = kind != null ? kind : stored != null ? stored.kind() : null;

        for (int column : new int[] {NAME, CATEGORY, SALE_UNIT, REQUIRE_VALIDATION}) {
            if (input.cell(column).blank()) problems.add(column, "REQUIRED");
        }
        if (update && input.cell(ACTIVE).blank()) problems.add(ACTIVE, "REQUIRED");
        if (checkedKind == ProductKind.MEDICINE) {
            if (input.cell(GENERIC).blank()) problems.add(GENERIC, "REQUIRED");
            if (input.cell(DOSAGE).blank()) problems.add(DOSAGE, "REQUIRED");
        }
        Boolean requireValidation = bool(input, REQUIRE_VALIDATION, problems);
        Boolean active = input.cell(ACTIVE).blank() ? Boolean.FALSE : bool(input, ACTIVE, problems);

        UUID categoryId = null;
        if (!input.cell(CATEGORY).blank() && !problems.has(CATEGORY)) {
            String lower = input.text(CATEGORY).toLowerCase(Locale.ROOT);
            if (stored != null && stored.category().name().toLowerCase(Locale.ROOT).equals(lower)) {
                categoryId = stored.category().id();
            } else {
                categoryId = activeCategoriesByLowerName.get(lower);
                if (categoryId == null) problems.add(CATEGORY, "UNKNOWN_CATEGORY");
            }
        }

        var fields = validateCatalog(input, checkedKind, categoryId, requireValidation, active, problems);

        boolean pricing = false;
        boolean priceUnknown = false;
        Money price = null;
        Money mrp = null;
        boolean priceCellIgnored = false;
        if (admin) {
            price = money(input, PRICE, problems);
            mrp = money(input, MRP, problems);
            priceUnknown = !input.cell(PRICE).blank() && price == null;
            if (!input.cell(MRP).blank() && input.cell(PRICE).blank()) problems.add(MRP, "MRP_NEEDS_PRICE");
            if (price != null && mrp != null) {
                try {
                    ProductRules.validatePricing(price, mrp);
                } catch (InvalidCatalogException refused) {
                    problems.add(MRP, "sellingPriceAboveMrp".equals(refused.field()) ? "PRICE_ABOVE_MRP" : "INVALID");
                }
            }
            pricing = price != null;
        } else {
            priceCellIgnored = ignoredChange(input.cell(PRICE), stored == null ? null : stored.sellingPrice(), update && stored != null)
                    || ignoredChange(input.cell(MRP), stored == null ? null : stored.mrp(), update && stored != null);
        }

        if (Boolean.TRUE.equals(active) && !problems.has(ACTIVE) && !priceUnknown) {
            try {
                ProductRules.requirePurchasable(true, pricing ? price : stored == null ? null : stored.sellingPrice());
            } catch (PriceRequiredException unpriced) {
                problems.add(ACTIVE, "PRICE_REQUIRED");
            }
        }

        if (!problems.isEmpty()) {
            return new RowOutcome(Outcome.PROBLEM, id, kind, version, null, false, null, null,
                    problems.list(), priceCellIgnored);
        }
        if (!update) {
            return new RowOutcome(Outcome.CREATE, null, kind, null, fields, pricing, price, mrp, List.of(),
                    priceCellIgnored);
        }
        var submitted = submitted(input, categoryId, requireValidation, active);
        var diff = ProductRules.diff(stored.fields(), ProductRules.normalizeCatalog(submitted),
                stored.sellingPrice(), pricing ? price : stored.sellingPrice(),
                stored.mrp(), pricing ? mrp : stored.mrp());
        if (diff.isEmpty()) {
            return new RowOutcome(Outcome.UNCHANGED, id, kind, version, fields, false, null, null, List.of(),
                    priceCellIgnored);
        }
        if (stored.version() != version) {
            problems.add(VERSION, "STALE");
            return new RowOutcome(Outcome.PROBLEM, id, kind, version, null, false, null, null,
                    problems.list(), priceCellIgnored);
        }
        return new RowOutcome(Outcome.UPDATE, id, kind, version, fields, pricing, price, mrp, List.of(),
                priceCellIgnored);
    }

    /**
     * Whether any derived cell of the row differs from {@code expected}, the five strings the export would write for
     * the row's stored Product today ({@code ""} for an empty cell). A column the header lacks is not compared.
     * Numbers compare by value, so {@code 10}, {@code 10.0} and {@code 10.00} are equal; enum names ignore case. A
     * blank cell where a value is expected, a value where none is, a formula, an error cell and number text longer than
     * {@value #MAX_DERIVED_NUMBER} characters all differ.
     */
    static boolean derivedChanged(RowInput input, List<String> expected) {
        for (int i = 0; i < DERIVED_COLUMNS.size(); i++) {
            var cell = input.derived().get(i);
            if (cell == null) continue;
            String want = expected.get(i);
            if (cell.formula() || cell.error()) return true;
            if (cell.blank()) {
                if (!want.isEmpty()) return true;
                continue;
            }
            if (want.isEmpty()) return true;
            String text = cell.text();
            if (DERIVED_NUMBERS.contains(i)) {
                if (text.length() > MAX_DERIVED_NUMBER) return true;
                try {
                    if (new BigDecimal(text).compareTo(new BigDecimal(want)) != 0) return true;
                } catch (NumberFormatException notANumber) {
                    return true;
                }
            } else if (!text.equalsIgnoreCase(want)) {
                return true;
            }
        }
        return false;
    }

    /** The UUID in an {@code id} cell's text, or null when the text is not a UUID in its canonical form. */
    static UUID productId(String text) {
        return text != null && UUID_TEXT.matcher(text).matches() ? UUID.fromString(text) : null;
    }

    /** Text that a spreadsheet application would run as a formula (OWASP CSV Injection). */
    private static boolean formulaLike(String text) {
        if (text == null || text.isEmpty()) return false;
        char first = text.charAt(0);
        return first == '=' || first == '+' || first == '-' || first == '@';
    }

    private static Boolean bool(RowInput input, int column, Problems problems) {
        if (input.cell(column).blank() || problems.has(column)) return null;
        String text = input.text(column);
        if (text.equalsIgnoreCase("true")) return Boolean.TRUE;
        if (text.equalsIgnoreCase("false")) return Boolean.FALSE;
        problems.add(column, "INVALID");
        return null;
    }

    private static Money money(RowInput input, int column, Problems problems) {
        if (input.cell(column).blank() || problems.has(column)) return null;
        try {
            return Money.parse(input.text(column));
        } catch (InvalidMoneyException invalid) {
            problems.add(column, "INVALID");
            return null;
        }
    }

    /** The end of a prefix of at most {@code max} chars that does not split a surrogate pair. */
    private static int safeEnd(String text, int max) {
        if (text.length() <= max) return text.length();
        return Character.isHighSurrogate(text.charAt(max - 1)) ? max - 1 : max;
    }

    /** A Moderator's filled price cell counts as ignored when the row is new or the value is not the stored one. */
    private static boolean ignoredChange(ImportSheet.Cell cell, Money stored, boolean existing) {
        if (cell.blank()) return false;
        if (!existing || stored == null || cell.text() == null) return true;
        try {
            // Compared as a number only: the cell is never validated, so "12.500" equals a stored 12.50.
            return new BigDecimal(cell.text()).compareTo(stored.value()) != 0;
        } catch (NumberFormatException notANumber) {
            return true;
        }
    }

    private static ProductRules.CatalogFields submitted(RowInput input, UUID categoryId, Boolean requireValidation,
                                                        Boolean active) {
        return new ProductRules.CatalogFields(input.text(NAME), input.text(BRAND), input.text(GENERIC),
                input.text(MANUFACTURER), input.text(DOSAGE), input.text(SALE_UNIT), input.text(DESCRIPTION),
                categoryId, requireValidation, active);
    }

    /**
     * Runs {@link ProductRules#validateCatalog} until it accepts the fields, recording INVALID on each refused
     * column and replacing that value with a harmless one, so one row can report several problems.
     */
    private static ProductRules.CatalogFields validateCatalog(RowInput input, ProductKind kind, UUID categoryId,
                                                              Boolean requireValidation, Boolean active,
                                                              Problems problems) {
        var values = new HashMap<String, Object>();
        for (int column : new int[] {NAME, BRAND, GENERIC, MANUFACTURER, DOSAGE, SALE_UNIT, DESCRIPTION}) {
            values.put(COLUMNS.get(column), input.text(column));
        }
        // With an unknown kind only the length and character rules of the medicine fields are checked.
        if (kind == null) {
            if (values.get("genericName") == null) values.put("genericName", "x");
            if (values.get("dosageForm") == null) values.put("dosageForm", "x");
        }
        values.put("category", categoryId == null ? PLACEHOLDER_CATEGORY : categoryId);
        values.put("requireValidation", requireValidation == null ? Boolean.FALSE : requireValidation);
        values.put("active", active == null ? Boolean.FALSE : active);
        ProductKind checked = kind == null ? ProductKind.MEDICINE : kind;
        for (int round = 0; round < MAX_VALIDATION_ROUNDS; round++) {
            try {
                return ProductRules.validateCatalog(checked, new ProductRules.CatalogFields(
                        (String) values.get("name"), (String) values.get("brandName"),
                        (String) values.get("genericName"), (String) values.get("manufacturer"),
                        (String) values.get("dosageForm"), (String) values.get("saleUnit"),
                        (String) values.get("description"), (UUID) values.get("category"),
                        (Boolean) values.get("requireValidation"), (Boolean) values.get("active")));
            } catch (InvalidCatalogException refused) {
                String column = "categoryId".equals(refused.field()) ? "category" : refused.field();
                int index = COLUMNS.indexOf(column);
                if (index < 0) return null;
                problems.add(index, "INVALID");
                boolean required = index == NAME || index == SALE_UNIT
                        || checked == ProductKind.MEDICINE && (index == GENERIC || index == DOSAGE);
                values.put(column, required ? "x" : null);
            }
        }
        return null;
    }

    /** The first problem of each column of one row, listed in template column order. */
    private static final class Problems {
        private final RowInput input;
        private final String[] codes = new String[COLUMNS.size()];

        Problems(RowInput input) { this.input = input; }

        void add(int column, String code) { if (codes[column] == null) codes[column] = code; }
        boolean has(int column) { return codes[column] != null; }
        boolean isEmpty() { for (String code : codes) if (code != null) return false; return true; }

        List<Problem> list() {
            String name = input.text(NAME);
            String product = name == null ? null : name.substring(0, safeEnd(name, 160));
            var list = new ArrayList<Problem>();
            for (int column = 0; column < codes.length; column++) {
                if (codes[column] != null) list.add(new Problem(input.row(), COLUMNS.get(column), codes[column], product));
            }
            return List.copyOf(list);
        }
    }
}
