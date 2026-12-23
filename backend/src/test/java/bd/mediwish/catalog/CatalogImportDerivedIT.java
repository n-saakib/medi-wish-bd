package bd.mediwish.catalog;

import de.siegmar.fastcsv.writer.CsvWriter;
import de.siegmar.fastcsv.writer.LineDelimiter;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.StringWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogExportIT.DERIVED;
import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.F4_EXPECTED;
import static bd.mediwish.catalog.CatalogExportIT.F4_KEYS;
import static bd.mediwish.catalog.CatalogExportIT.HEADER_NAMES;
import static bd.mediwish.catalog.CatalogExportIT.derivedOf;
import static bd.mediwish.catalog.CatalogExportIT.f4;
import static bd.mediwish.catalog.CatalogExportIT.ids;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.StaffCatalogImportIT.expected;
import static bd.mediwish.catalog.StaffCatalogImportIT.problem;
import static bd.mediwish.catalog.StaffCatalogImportIT.start;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 22.01: a file exported with its derived columns imports unchanged, and no derived cell ever reaches a price,
 * a Product or a Discount (IT-I1 to IT-I4, R-D4, P7a). The other import rules are {@link StaffCatalogImportIT}.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
class CatalogImportDerivedIT {
    /** The strict report contract after Ticket 22.01: nine keys, {@code derivedCellsIgnored} after the price count. */
    static final List<String> REPORT_KEYS = List.of("applied", "rows", "created", "updated", "unchanged",
            "priceCellsIgnored", "derivedCellsIgnored", "problemRows", "problems");
    /** Edits of F4 rows A and B: every derived kind of change, values hard-coded. */
    static final List<String> EDITED_A = List.of("1.00", "PRODUCT", "FLAT", "50", "99.00");
    static final List<String> EDITED_B = List.of("1.00", "CATEGORY", "FLAT", "5.00", "49.00");

    /**
     * IT-I1, IT-I2, R-D4, AC3, AC4: an export of priced, unpriced, discounted and undiscounted Products imports
     * unchanged as Admin and as Moderator, in both formats. Edited derived cells reach no price, Product or Discount,
     * and a stored value that starts like a formula is still refused.
     */
    @Test
    @Tag("sanity")
    @Tag("regression")
    void anExportReimportsUnchangedAndEditedDerivedCellsChangeNothing() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var f4 = f4(api, admin);
            // Text the export guards with an apostrophe must come back as it was.
            var guarded = CatalogTestApi.draft("MEDICINE", id(api.category(admin, "'Quoted category")));
            guarded.put("name", "'Quoted নাপা");
            guarded.put("brandName", "＝Wide brand");
            guarded.put("description", "＠ home, line one\nline two");
            Map<String, Map<String, Object>> products = new LinkedHashMap<>();
            for (String key : F4_KEYS) products.put(f4.id(key), f4.products().get(key));
            var quoted = api.price(admin, api.createProduct(admin, guarded), "25.00", "30.00");
            products.put((String) quoted.get("id"), api.get(admin, quoted.get("id")));
            var before = state(api);

            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    byte[] file = export(api, actor, format);
                    String name = "export." + format;
                    var unchanged = expected(false, 8, 0, 0, 8, 0, 0);
                    assertThat(report(imports.preview(actor, name, file))).as(actor.role() + " " + format)
                            .isEqualTo(unchanged);
                    unchanged.put("applied", true);
                    assertThat(report(imports.apply(actor, UUID.randomUUID(), name, file)))
                            .as(actor.role() + " " + format).isEqualTo(unchanged);
                }
            }
            assertThat(state(api)).as("an unchanged re-import writes nothing").isEqualTo(before);
            for (var product : products.entrySet()) {
                assertThat(api.get(admin, product.getKey())).isEqualTo(product.getValue());
            }

            var listedDiscounts = activeDiscounts(api, admin);
            assertThat(listedDiscounts).hasSize(3);
            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    byte[] file = edited(api, actor, format, f4);
                    String name = "edited." + format;
                    var edited = expected(false, 8, 0, 0, 8, 0, 2);
                    assertThat(report(imports.preview(actor, name, file))).as(actor.role() + " " + format)
                            .isEqualTo(edited);
                    edited.put("applied", true);
                    assertThat(report(imports.apply(actor, UUID.randomUUID(), name, file)))
                            .as(actor.role() + " " + format).isEqualTo(edited);
                }
            }
            assertThat(state(api)).as("edited derived cells write nothing").isEqualTo(before);
            assertThat(activeDiscounts(api, admin)).isEqualTo(listedDiscounts);
            for (String key : F4_KEYS) {
                var view = api.get(admin, f4.id(key));
                assertThat(view).as(key).isEqualTo(f4.products().get(key));
                assertThat(derivedOf(view)).as(key).isEqualTo(F4_EXPECTED.get(key));
                assertThat(derivedOf(api.get(moderator, f4.id(key)))).as(key).isEqualTo(F4_EXPECTED.get(key));
            }

            // A new row cannot get a price from its derived cells: it stays unpriced and gets no Discount.
            long discounts = api.database().single("SELECT count(*) FROM discounts", Long.class);
            for (var actor : List.of(admin, moderator)) {
                String name = "Derived new " + actor.role();
                Map<String, String> cells = Map.of("kind", "EQUIPMENT", "name", name,
                        "category", (String) f4.products().get("a").get("categoryName"), "saleUnit", "1 piece",
                        "requireValidation", "false", "active", "false",
                        "derived.effectivePrice", "10.00", "derived.discountTargetType", "PRODUCT",
                        "derived.discountKind", "FLAT", "derived.discountValue", "5.00");
                var row = new ArrayList<>(HEADER_NAMES.stream().map(column -> cells.getOrDefault(column, "")).toList());
                row.set(HEADER_NAMES.indexOf("derived.discountSaving"), "5.00");
                byte[] file = csvFile(List.of(HEADER_NAMES, row));
                var created = expected(false, 1, 1, 0, 0, 0, 1);
                assertThat(report(imports.preview(actor, "derived-new.csv", file))).as(actor.role())
                        .isEqualTo(created);
                created.put("applied", true);
                assertThat(report(imports.apply(actor, UUID.randomUUID(), "derived-new.csv", file))).as(actor.role())
                        .isEqualTo(created);
                var view = api.get(admin, api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                        name));
                assertThat(view).as(actor.role()).containsEntry("status", "NEEDS_PRICE")
                        .containsEntry("sellingPrice", null).containsEntry("mrp", null)
                        .containsEntry("effectivePrice", null).containsEntry("appliedDiscount", null);
            }
            assertThat(api.database().single("SELECT count(*) FROM discounts", Long.class)).isEqualTo(discounts);

            var dash = CatalogTestApi.draft("EQUIPMENT", id(api.category(admin, "Formula category")));
            dash.put("name", "Dash gauze");
            dash.put("description", "-for wounds");
            String dashId = (String) api.createProduct(admin, dash).get("id");
            for (String format : List.of("csv", "xlsx")) {
                byte[] file = export(api, admin, format);
                int row = ids(parse(format, file)).indexOf(dashId) + 2; // the header is row 1
                assertThat(report(imports.preview(admin, "export." + format, file))).as(format)
                        .containsEntry("problemRows", 1)
                        .containsEntry("problems", List.of(problem(row, "description", "FORMULA", "Dash gauze")));
            }
        }
    }

    /**
     * IT-I4 (P7a) on real prices and Discounts: unedited files count 0, two edited rows count 2 for both roles in
     * preview and apply, numeric XLSX cells compare by value, a 15-column file counts 0, the report has exactly the
     * nine keys, the accepted P7a limitation counts untouched rows after a Discount ends, and a replay returns the
     * count stored at apply time.
     */
    @Test
    void derivedCellsIgnoredCountsOnlyRowsThatDifferFromTodaysValues() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var f4 = f4(api, admin);
            byte[] csv = export(api, admin, "csv");
            byte[] xlsx = export(api, admin, "xlsx");

            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    byte[] unedited = format.equals("csv") ? csv : xlsx;
                    var response = imports.preview(actor, "unedited." + format, unedited);
                    assertThat(json(response).keySet()).containsExactlyElementsOf(REPORT_KEYS);
                    assertThat(report(response)).as(actor.role() + " " + format)
                            .containsEntry("derivedCellsIgnored", 0);

                    byte[] edited = edited(api, actor, format, f4);
                    assertThat(report(imports.preview(actor, "edited." + format, edited)))
                            .as(actor.role() + " " + format).containsEntry("derivedCellsIgnored", 2);
                    var applied = imports.apply(actor, UUID.randomUUID(), "edited." + format, edited);
                    assertThat(json(applied).keySet()).containsExactlyElementsOf(REPORT_KEYS);
                    assertThat(report(applied)).as(actor.role() + " " + format)
                            .containsEntry("applied", true).containsEntry("derivedCellsIgnored", 2);
                }
            }

            // Numbers by value: an XLSX whose derived price, value and saving became number cells (90 for 90.00).
            byte[] numeric = xlsxFile(parse("xlsx", xlsx), true);
            assertThat(report(imports.preview(admin, "numeric.xlsx", numeric)))
                    .isEqualTo(expected(false, 7, 0, 0, 7, 0, 0));
            // A 15-column template file has no derived cells to compare.
            byte[] template = CatalogImportTestApi.csv(List.of(updateRow(f4.products().get("a"), Map.of()),
                    updateRow(f4.products().get("b"), Map.of())));
            assertThat(report(imports.preview(admin, "template.csv", template)))
                    .isEqualTo(expected(false, 2, 0, 0, 2, 0, 0));

            // Applied before any price change: the stored count is 0.
            UUID replayed = UUID.randomUUID();
            var stored = report(imports.apply(admin, replayed, "unedited.csv", csv));
            assertThat(stored).isEqualTo(expected(true, 7, 0, 0, 7, 0, 0));

            // P7a-limit, accepted behaviour: after Discount DP ends, the untouched cells of B and F (the rows DP
            // priced) differ from today's values and count, although nobody edited them.
            DiscountTestApi.successful(api.send("POST", "/api/staff/discounts/" + f4.discounts().get("dp").get("id")
                    + "/end", admin, Map.of("version", f4.discounts().get("dp").get("version"))), 200);
            assertThat(derivedOf(api.get(admin, f4.id("b")))).containsExactly("50.00", "", "", "", "");
            assertThat(report(imports.preview(admin, "unedited.csv", csv)))
                    .isEqualTo(expected(false, 7, 0, 0, 7, 0, 2));
            assertThat(report(imports.preview(moderator, "unedited.xlsx", xlsx)))
                    .isEqualTo(expected(false, 7, 0, 0, 7, 0, 2));

            // The replay returns the count stored at apply time, not today's recomputation.
            assertThat(report(imports.apply(admin, replayed, "unedited.csv", csv))).isEqualTo(stored);
            // Positive control: a new apply of the same bytes does recompute, and counts the two rows.
            assertThat(report(imports.apply(admin, UUID.randomUUID(), "unedited.csv", csv)))
                    .isEqualTo(expected(true, 7, 0, 0, 7, 0, 2));
            assertThat(api.database().single("SELECT derived_cells_ignored FROM catalog_imports WHERE id = ?",
                    Integer.class, replayed)).isZero();
        }
    }

    /**
     * What an import must never change: every Product and Discount row as JSON, in id order, and the Product and
     * Discount history row counts.
     */
    private static List<String> state(CatalogTestApi api) throws Exception {
        var database = api.database();
        List<String> state = new ArrayList<>(database.query("SELECT to_jsonb(p)::text FROM products p ORDER BY id",
                row -> row.getString(1)));
        state.addAll(database.query("SELECT to_jsonb(d)::text FROM discounts d ORDER BY id", row -> row.getString(1)));
        state.add("product_changes=" + database.single("SELECT count(*) FROM product_changes", Long.class));
        state.add("discount_changes=" + database.single("SELECT count(*) FROM discount_changes", Long.class));
        return state;
    }

    /** The rows of a parsed export with one Product's five derived cells replaced. */
    private static List<List<String>> edit(List<List<String>> rows, String productId, List<String> derived) {
        List<List<String>> edited = new ArrayList<>();
        boolean found = false;
        for (var row : rows) {
            var copy = new ArrayList<>(row);
            if (row.getFirst().equals(productId)) {
                for (int i = 0; i < derived.size(); i++) copy.set(DERIVED + i, derived.get(i));
                found = true;
            }
            edited.add(copy);
        }
        assertThat(found).as("edited row present").isTrue();
        return edited;
    }

    /** Parsed rows written back as the export writes CSV: UTF-8 with a BOM, RFC 4180 quoting and CRLF. */
    private static byte[] csvFile(List<List<String>> rows) throws IOException {
        var text = new StringWriter();
        text.write('\uFEFF');
        try (var writer = CsvWriter.builder().lineDelimiter(LineDelimiter.CRLF).build(text)) {
            for (var row : rows) writer.writeRecord(row);
        }
        return text.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * Parsed rows as a first-sheet XLSX of text cells; empty cells are absent. With {@code numbers}, the derived price,
     * value and saving cells of data rows become number cells without trailing zeros ({@code 90.00} → {@code 90}).
     */
    static byte[] xlsxFile(List<List<String>> rows, boolean numbers) {
        List<List<Object>> sheet = new ArrayList<>();
        for (int r = 0; r < rows.size(); r++) {
            List<Object> cells = new ArrayList<>();
            for (int c = 0; c < rows.get(r).size(); c++) {
                String value = rows.get(r).get(c);
                boolean number = numbers && r > 0 && List.of(DERIVED, DERIVED + 3, DERIVED + 4).contains(c);
                cells.add(value.isEmpty() ? null : number
                        ? new ImportFixtures.RawNumber(new BigDecimal(value).stripTrailingZeros().toPlainString())
                        : value);
            }
            sheet.add(cells);
        }
        return ImportFixtures.xlsx(sheet);
    }

    private static byte[] export(CatalogTestApi api, CatalogTestApi.Actor actor, String format) throws Exception {
        var response = api.download(actor, EXPORT + "?format=" + format);
        assertThat(response.statusCode()).isEqualTo(200);
        return response.body();
    }

    /** The actor's export with F4 rows A and B edited ({@link #EDITED_A}, {@link #EDITED_B}), in the same format. */
    private static byte[] edited(CatalogTestApi api, CatalogTestApi.Actor actor, String format,
            CatalogExportIT.F4 f4) throws Exception {
        var rows = parse(format, export(api, actor, format));
        rows = edit(edit(rows, f4.id("a"), EDITED_A), f4.id("b"), EDITED_B);
        return format.equals("csv") ? csvFile(rows) : xlsxFile(rows, false);
    }

    /** Every active Discount as {@code GET /api/staff/discounts} lists it. */
    private static List<?> activeDiscounts(CatalogTestApi api, CatalogTestApi.Actor admin) throws Exception {
        var response = api.send("GET", "/api/staff/discounts?status=ACTIVE&size=50", admin, null);
        assertThat(response.statusCode()).isEqualTo(200);
        return (List<?>) json(response).get("items");
    }
}
