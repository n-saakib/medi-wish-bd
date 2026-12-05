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
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogExportDerivedIT.F4_EXPECTED;
import static bd.mediwish.catalog.CatalogExportDerivedIT.F4_KEYS;
import static bd.mediwish.catalog.CatalogExportDerivedIT.f4;
import static bd.mediwish.catalog.CatalogExportIT.DERIVED;
import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.derivedOf;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.StaffCatalogImportIT.expected;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 22.01 T5 IT-I1…IT-I4: an export with the five derived columns imports through real multipart HTTP and
 * PostgreSQL. Derived cells never reach a price, field or Discount, and the report counts the rows whose derived
 * cells differ from today's values ({@code derivedCellsIgnored}, P7a).
 */
@Tag("integration")
@Tag("contract")
class CatalogImportDerivedIT {
    /** The strict report contract after Ticket 22.01: nine keys, {@code derivedCellsIgnored} after the price count. */
    static final List<String> REPORT_KEYS = List.of("applied", "rows", "created", "updated", "unchanged",
            "priceCellsIgnored", "derivedCellsIgnored", "problemRows", "problems");
    /** Edits of F4 rows A and B: every derived kind of change, values hard-coded. */
    static final List<String> EDITED_A = List.of("1.00", "PRODUCT", "FLAT", "50", "99.00");
    static final List<String> EDITED_B = List.of("1.00", "CATEGORY", "FLAT", "5.00", "49.00");

    /** IT-I1: an export with Discounts, CSV and XLSX, imports as Admin and Moderator with every row unchanged. */
    @Test
    @Tag("sanity")
    void anExportWithDiscountsReimportsUnchangedForAdminAndModerator() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var f4 = f4(api, admin);
            var before = state(api);
            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    byte[] file = export(api, actor, format);
                    String name = "derived." + format;
                    var unchanged = expected(false, 7, 0, 0, 7, 0, 0);
                    assertThat(report(imports.preview(actor, name, file))).as(actor.role() + " " + format)
                            .isEqualTo(unchanged);
                    unchanged.put("applied", true);
                    assertThat(report(imports.apply(actor, UUID.randomUUID(), name, file)))
                            .as(actor.role() + " " + format).isEqualTo(unchanged);
                }
            }
            assertThat(state(api)).isEqualTo(before);
            for (String key : F4_KEYS) {
                assertThat(api.get(admin, f4.id(key))).as(key).isEqualTo(f4.products().get(key));
            }
        }
    }

    /**
     * IT-I2: edited derived price, kind, value and saving cells, CSV and XLSX, as Admin and as Moderator: nothing is
     * written, and the row counts equal IT-I1's; only {@code derivedCellsIgnored} names the two edited rows.
     */
    @Test
    void editedDerivedCellsChangeNoPriceProductOrDiscount() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var f4 = f4(api, admin);
            var before = state(api);
            var listedDiscounts = activeDiscounts(api, admin);
            assertThat(listedDiscounts).hasSize(3);
            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    byte[] file = edited(api, actor, format, f4);
                    String name = "edited." + format;
                    var edited = expected(false, 7, 0, 0, 7, 0, 2);
                    assertThat(report(imports.preview(actor, name, file))).as(actor.role() + " " + format)
                            .isEqualTo(edited);
                    edited.put("applied", true);
                    assertThat(report(imports.apply(actor, UUID.randomUUID(), name, file)))
                            .as(actor.role() + " " + format).isEqualTo(edited);
                }
            }
            assertThat(state(api)).isEqualTo(before);
            assertThat(activeDiscounts(api, admin)).isEqualTo(listedDiscounts);
            for (String key : F4_KEYS) {
                var view = api.get(admin, f4.id(key));
                assertThat(view).as(key).isEqualTo(f4.products().get(key));
                assertThat(derivedOf(view)).as(key).isEqualTo(F4_EXPECTED.get(key));
            }
        }
    }

    /** IT-I3: an unknown {@code derived.foo} column refuses the file and writes nothing; without it, it previews. */
    @Test
    void anUnknownDerivedColumnRefusesTheFile() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            f4(api, admin);
            var rows = parse("csv", export(api, admin, "csv"));
            List<List<String>> extended = new ArrayList<>();
            for (int r = 0; r < rows.size(); r++) {
                var row = new ArrayList<>(rows.get(r));
                row.add(r == 0 ? "derived.foo" : "x");
                extended.add(row);
            }
            var before = imports.counts();
            var beforeState = state(api);
            assertError(imports.preview(admin, "foo.csv", csvFile(extended)), 400, "IMPORT_COLUMNS_INVALID");
            assertError(imports.apply(admin, UUID.randomUUID(), "foo.csv", csvFile(extended)), 400,
                    "IMPORT_COLUMNS_INVALID");
            assertError(imports.preview(admin, "foo.xlsx", xlsxFile(extended, false)), 400, "IMPORT_COLUMNS_INVALID");
            assertThat(imports.counts()).isEqualTo(before);
            assertThat(state(api)).isEqualTo(beforeState);
            // Positive control: the same file without derived.foo previews.
            assertThat(report(imports.preview(admin, "plain.csv", csvFile(rows))))
                    .isEqualTo(expected(false, 7, 0, 0, 7, 0, 0));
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

    /** The import harness with a movable Discount calendar fixed to {@link DiscountTestApi#TODAY}. */
    static CatalogImportTestApi start() throws Exception {
        var imports = CatalogImportTestApi.start(MovableDiscountCalendar.class);
        try {
            imports.catalog.application().bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
            return imports;
        } catch (Exception failure) {
            imports.close();
            throw failure;
        }
    }

    /**
     * What an import must never change: every Product and Discount row as JSON, in id order, and the Product and
     * Discount history row counts.
     */
    static List<String> state(CatalogTestApi api) throws Exception {
        var database = api.database();
        List<String> state = new ArrayList<>(database.query("SELECT to_jsonb(p)::text FROM products p ORDER BY id",
                row -> row.getString(1)));
        state.addAll(database.query("SELECT to_jsonb(d)::text FROM discounts d ORDER BY id", row -> row.getString(1)));
        state.add("product_changes=" + database.single("SELECT count(*) FROM product_changes", Long.class));
        state.add("discount_changes=" + database.single("SELECT count(*) FROM discount_changes", Long.class));
        return state;
    }

    /** The rows of a parsed export with one Product's five derived cells replaced. */
    static List<List<String>> edit(List<List<String>> rows, String productId, List<String> derived) {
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
    static byte[] csvFile(List<List<String>> rows) throws IOException {
        var text = new StringWriter();
        text.write('﻿');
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
            CatalogExportDerivedIT.F4 f4) throws Exception {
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
