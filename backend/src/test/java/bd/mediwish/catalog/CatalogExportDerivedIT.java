package bd.mediwish.catalog;

import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.net.http.HttpResponse;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogExportIT.DERIVED;
import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.HEADER_NAMES;
import static bd.mediwish.catalog.CatalogExportIT.derivedOf;
import static bd.mediwish.catalog.CatalogExportIT.id;
import static bd.mediwish.catalog.CatalogExportIT.ids;
import static bd.mediwish.catalog.CatalogExportIT.listIds;
import static bd.mediwish.catalog.CatalogExportIT.listItems;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 22.01 T5 IT-D1…IT-D6: the five derived columns of the export on the real application and PostgreSQL, with
 * Discounts created through the API and a fixed business date. Expected cells are hard-coded (TESTING.md), and also
 * compared with the staff list, which is the acceptance oracle (AC2).
 */
@Tag("integration")
@Tag("contract")
class CatalogExportDerivedIT {
    static final List<String> F4_KEYS = List.of("a", "b", "c", "d", "e", "f", "g");
    /**
     * Fixture F4's derived cells (browser test plan section 3.3), independent of production code: A's Product 10 %
     * beats Category P's flat 5.00; C is unpriced; D has no Discount; E's 12.50 × 13 % = 1.625 rounds HALF_UP to
     * 1.63; the inactive F still gets P's Discount; G's 4.00 is below the flat 5.00, so that Discount is skipped.
     */
    static final Map<String, List<String>> F4_EXPECTED = Map.of(
            "a", List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00"),
            "b", List.of("45.00", "CATEGORY", "FLAT", "5.00", "5.00"),
            "c", List.of("", "", "", "", ""),
            "d", List.of("80.00", "", "", "", ""),
            "e", List.of("10.87", "PRODUCT", "PERCENTAGE", "13", "1.63"),
            "f", List.of("25.00", "CATEGORY", "FLAT", "5.00", "5.00"),
            "g", List.of("4.00", "", "", "", ""));

    /** IT-D1: every row's derived cells equal the staff list and F4's hard-coded values, in CSV and XLSX. */
    @Test
    @Tag("sanity")
    void derivedCellsEqualTheStaffListAndTheHardCodedValuesInBothFormats() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var f4 = f4(api, admin);
            var listed = byId(listItems(api, admin, ""));
            // Positive control: the staff list itself shows F4's values, so the fixture really is discounted.
            for (String key : F4_KEYS) {
                assertThat(derivedOf(listed.get(f4.id(key)))).as("list " + key).isEqualTo(F4_EXPECTED.get(key));
            }
            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format);
                CatalogExportIT.assertFile(response, format);
                if (format.equals("xlsx")) assertStringCells(response.body());
                var rows = parse(format, response.body());
                assertThat(rows.getFirst()).as(format).isEqualTo(HEADER_NAMES);
                var exported = rowsById(rows);
                assertThat(exported.keySet()).as(format).isEqualTo(listed.keySet());
                for (var entry : exported.entrySet()) {
                    assertThat(entry.getValue()).as(format).hasSize(20);
                    assertThat(entry.getValue().subList(DERIVED, 20)).as(format + " " + entry.getKey())
                            .isEqualTo(derivedOf(listed.get(entry.getKey())));
                }
                for (String key : F4_KEYS) {
                    assertThat(exported.get(f4.id(key)).subList(DERIVED, 20)).as(format + " " + key)
                            .isEqualTo(F4_EXPECTED.get(key));
                    // The stored columns stay the stored values: A's sellingPrice is 100.00, not its effective 90.00.
                    assertThat(exported.get(f4.id(key)).subList(0, DERIVED)).as(format + " stored " + key)
                            .isEqualTo(CatalogExportIT.storedRow(api.get(admin, f4.id(key))));
                }
                assertThat(exported.get(f4.id("a")).get(CatalogImportRules.PRICE)).isEqualTo("100.00");
            }
        }
    }

    /** IT-D2: Ticket 16's greatest-Discount cases, each with hard-coded expected cells. */
    @Test
    void theGreatestEligibleDiscountAppearsWithTiesAndOverPriceCases() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            // (a) A Product 10 % (10.00) and a larger Category flat 15.00 on one Product: the Category one appears.
            UUID larger = id(api.category(admin, "Larger category " + UUID.randomUUID()));
            var x = priced(api, admin, larger, "Greatest X", "100.00");
            discount(api, admin, "PRODUCT", id(x), "PERCENTAGE", "10", TODAY);
            discount(api, admin, "CATEGORY", larger, "FLAT", "15.00", TODAY);
            // (b) Equal savings, Product 5 % of 200.00 and Category flat 10.00: the PRODUCT one appears.
            UUID tied = id(api.category(admin, "Tied category " + UUID.randomUUID()));
            var y = priced(api, admin, tied, "Greatest Y", "200.00");
            discount(api, admin, "CATEGORY", tied, "FLAT", "10.00", TODAY);
            discount(api, admin, "PRODUCT", id(y), "PERCENTAGE", "5", TODAY);
            // (c) A Category flat 20.00 at or above two members' prices is skipped for them only.
            UUID over = id(api.category(admin, "Over-price category " + UUID.randomUUID()));
            var equal = priced(api, admin, over, "Greatest Z equal", "20.00");
            var below = priced(api, admin, over, "Greatest Z below", "15.00");
            var above = priced(api, admin, over, "Greatest Z above", "50.00");
            discount(api, admin, "CATEGORY", over, "FLAT", "20.00", TODAY);

            Map<Map<String, Object>, List<String>> expected = new LinkedHashMap<>();
            expected.put(x, List.of("85.00", "CATEGORY", "FLAT", "15.00", "15.00"));
            expected.put(y, List.of("190.00", "PRODUCT", "PERCENTAGE", "5", "10.00"));
            expected.put(equal, List.of("20.00", "", "", "", ""));
            expected.put(below, List.of("15.00", "", "", "", ""));
            expected.put(above, List.of("30.00", "CATEGORY", "FLAT", "20.00", "20.00"));
            var listed = byId(listItems(api, admin, ""));
            for (String format : List.of("csv", "xlsx")) {
                var exported = rowsById(parse(format, api.download(admin, EXPORT + "?format=" + format).body()));
                for (var entry : expected.entrySet()) {
                    String productId = (String) entry.getKey().get("id");
                    assertThat(exported.get(productId).subList(DERIVED, 20))
                            .as(format + " " + entry.getKey().get("name")).isEqualTo(entry.getValue());
                    assertThat(derivedOf(listed.get(productId))).as("list " + entry.getKey().get("name"))
                            .isEqualTo(entry.getValue());
                }
            }
        }
    }

    /**
     * IT-D3: a Discount starting tomorrow is absent today and present after the business date moves, and the file
     * name moves with it. One export reads the date once: when the calendar changes after the export's first read,
     * the prices and the file name both keep that first date (E2).
     */
    @Test
    void derivedValuesAndTheFileNameFollowOneBusinessDate() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Business date category " + UUID.randomUUID()));
            var product = priced(api, admin, category, "Business date product", "40.00");
            LocalDate tomorrow = TODAY.plusDays(1);
            discount(api, admin, "PRODUCT", id(product), "PERCENTAGE", "25", tomorrow);
            String productId = (String) product.get("id");
            var undiscounted = List.of("40.00", "", "", "", "");
            var discounted = List.of("30.00", "PRODUCT", "PERCENTAGE", "25", "10.00");

            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format);
                assertThat(fileName(response)).isEqualTo("medi-wish-catalog-20200115." + format);
                assertThat(rowsById(parse(format, response.body())).get(productId).subList(DERIVED, 20))
                        .as(format).isEqualTo(undiscounted);
            }
            assertThat(derivedOf(api.get(admin, productId))).isEqualTo(undiscounted);

            // Midnight in Dhaka during the export: its first read is today and every later read is tomorrow.
            calendar.advanceAfterFirstRead(TODAY, tomorrow);
            var crossing = api.download(admin, EXPORT + "?format=csv");
            assertThat(fileName(crossing)).isEqualTo("medi-wish-catalog-20200115.csv");
            assertThat(rowsById(parse("csv", crossing.body())).get(productId).subList(DERIVED, 20))
                    .isEqualTo(undiscounted);

            calendar.set(tomorrow);
            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format);
                assertThat(fileName(response)).isEqualTo("medi-wish-catalog-20200116." + format);
                assertThat(rowsById(parse(format, response.body())).get(productId).subList(DERIVED, 20))
                        .as(format).isEqualTo(discounted);
            }
            assertThat(derivedOf(api.get(admin, productId))).isEqualTo(discounted);
        }
    }

    /** IT-D4: every filter still exports the ids the staff list returns, and never changes a row's derived cells. */
    @Test
    void filtersSelectTheListedIdsAndNeverChangeDerivedValues() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var f4 = f4(api, admin);
            for (String format : List.of("csv", "xlsx")) {
                var all = rowsById(parse(format, api.download(admin, EXPORT + "?format=" + format).body()));
                for (String filter : List.of("q=" + f4.mark(), "categoryId=" + f4.p(), "categoryId=" + f4.q(),
                        "status=ACTIVE", "status=INACTIVE", "status=NEEDS_PRICE", "reviewRequired=true",
                        "q=" + f4.mark() + "&categoryId=" + f4.p() + "&status=ACTIVE")) {
                    var listed = listIds(api, admin, filter);
                    assertThat(listed).as(filter).isNotEmpty();
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format + "&" + filter).body());
                    assertThat(rows.getFirst()).isEqualTo(HEADER_NAMES);
                    assertThat(ids(rows)).as(format + " " + filter).containsExactlyElementsOf(listed);
                    for (var row : rows.subList(1, rows.size())) {
                        assertThat(row).as(format + " " + filter).isEqualTo(all.get(row.getFirst()));
                    }
                }
                for (String key : F4_KEYS) {
                    assertThat(all.get(f4.id(key)).subList(DERIVED, 20)).as(format + " " + key)
                            .isEqualTo(F4_EXPECTED.get(key));
                }
            }
        }
    }

    /**
     * IT-D5: 1,201 priced Products over three batches, interleaved across a Category with a 10 % Discount and one
     * without; Product flat Discounts on the rows either side of both batch boundaries. Every row is correct.
     */
    @Test
    void everyRowOfThreeBatchesCarriesItsOwnDerivedValues() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            UUID discounted = id(api.category(admin, "Discounted bulk category"));
            UUID plain = id(api.category(admin, "Plain bulk category"));
            // The same names in both Categories, so name order interleaves them and ties fall to the id.
            String names = "'Bulk product ' || lpad((n / 2)::text, 5, '0')";
            CatalogExportIT.insertPricedProducts(api, discounted, 601, names, "10.00");
            CatalogExportIT.insertPricedProducts(api, plain, 600, names, "20.00");
            discount(api, admin, "CATEGORY", discounted, "PERCENTAGE", "10", TODAY);
            List<List<String>> order = api.database().query(
                    "SELECT id::text, category_id::text FROM products ORDER BY lower(name), id",
                    row -> List.of(row.getString(1), row.getString(2)));
            assertThat(order).hasSize(1_201);
            Set<String> boundary = new HashSet<>();
            for (int position : List.of(499, 500, 999, 1_000)) {
                String productId = order.get(position).getFirst();
                boundary.add(productId);
                discount(api, admin, "PRODUCT", UUID.fromString(productId), "FLAT", "3.00", TODAY);
            }
            List<List<String>> expected = new ArrayList<>();
            for (var product : order) {
                boolean inDiscounted = product.get(1).equals(discounted.toString());
                List<String> derived;
                if (boundary.contains(product.getFirst())) {
                    derived = List.of(inDiscounted ? "7.00" : "17.00", "PRODUCT", "FLAT", "3.00", "3.00");
                } else {
                    derived = inDiscounted ? List.of("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00")
                            : List.of("20.00", "", "", "", "");
                }
                expected.add(derived);
            }
            assertThat(order.stream().map(List::getLast).distinct()).hasSize(2);

            for (String format : List.of("csv", "xlsx")) {
                var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                assertThat(ids(rows)).as(format).containsExactlyElementsOf(order.stream().map(List::getFirst).toList());
                assertThat(rows.subList(1, rows.size()).stream().map(row -> row.subList(DERIVED, 20)).toList())
                        .as(format).containsExactlyElementsOf(expected);
            }
        }
    }

    /** IT-D6: a Moderator's export holds the same rows and derived cells as the Admin's, in both formats (AC3, V1). */
    @Test
    void moderatorExportsTheSameDerivedCellsAsAdmin() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var f4 = f4(api, admin);
            // V1: the Moderator's own staff list already shows these values.
            var moderatorList = byId(listItems(api, moderator, ""));
            for (String key : F4_KEYS) {
                assertThat(derivedOf(moderatorList.get(f4.id(key)))).as("list " + key).isEqualTo(F4_EXPECTED.get(key));
            }
            for (String format : List.of("csv", "xlsx")) {
                var asAdmin = api.download(admin, EXPORT + "?format=" + format);
                var asModerator = api.download(moderator, EXPORT + "?format=" + format);
                CatalogExportIT.assertFile(asModerator, format);
                var moderatorRows = parse(format, asModerator.body());
                assertThat(moderatorRows).hasSize(8).isEqualTo(parse(format, asAdmin.body()));
                var exported = rowsById(moderatorRows);
                for (String key : F4_KEYS) {
                    assertThat(exported.get(f4.id(key)).subList(DERIVED, 20)).as(format + " " + key)
                            .isEqualTo(F4_EXPECTED.get(key));
                }
            }
        }
    }

    /** Fixture F4, its marker, Categories P and Q, Products A…G by key, and Discounts DA, DP and DE by name. */
    record F4(String mark, UUID p, UUID q, Map<String, Map<String, Object>> products,
              Map<String, Map<String, Object>> discounts) {
        String id(String key) { return (String) products.get(key).get("id"); }
    }

    /**
     * Fixture F4 (browser test plan section 3.3) through the real API on {@link DiscountTestApi#TODAY}: Category P
     * holds A (medicine 100.00 / MRP 120.00, review required), B (50.00), C (unpriced equipment), F (inactive 30.00) and
     * G (equipment 4.00); Category Q holds D (80.00) and E (12.50). Discounts: DA Product A 10 %, DP Category P flat
     * 5.00, DE Product E 13 %, all starting today with no end. Names carry the marker and sort A…G.
     */
    static F4 f4(CatalogTestApi api, CatalogTestApi.Actor admin) throws Exception {
        String mark = "f4" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        UUID p = id(api.category(admin, "Derived P " + mark));
        UUID q = id(api.category(admin, "Derived Q " + mark));
        Map<String, Map<String, Object>> created = new LinkedHashMap<>();
        var a = medicine(p, mark, "a");
        a.put("requireValidation", true);
        created.put("a", active(api, admin, api.price(admin, api.createProduct(admin, a), "100.00", "120.00")));
        created.put("b", active(api, admin, api.price(admin, api.createProduct(admin, medicine(p, mark, "b")),
                "50.00", null)));
        created.put("c", api.createProduct(admin, equipment(p, mark, "c")));
        created.put("d", active(api, admin, api.price(admin, api.createProduct(admin, medicine(q, mark, "d")),
                "80.00", null)));
        created.put("e", active(api, admin, api.price(admin, api.createProduct(admin, medicine(q, mark, "e")),
                "12.50", null)));
        created.put("f", api.price(admin, api.createProduct(admin, medicine(p, mark, "f")), "30.00", null));
        created.put("g", active(api, admin, api.price(admin, api.createProduct(admin, equipment(p, mark, "g")),
                "4.00", null)));
        Map<String, Map<String, Object>> discounts = new LinkedHashMap<>();
        discounts.put("da", discount(api, admin, "PRODUCT", id(created.get("a")), "PERCENTAGE", "10", TODAY));
        discounts.put("dp", discount(api, admin, "CATEGORY", p, "FLAT", "5.00", TODAY));
        discounts.put("de", discount(api, admin, "PRODUCT", id(created.get("e")), "PERCENTAGE", "13", TODAY));
        Map<String, Map<String, Object>> products = new LinkedHashMap<>();
        for (String key : F4_KEYS) products.put(key, api.get(admin, created.get(key).get("id")));
        return new F4(mark, p, q, products, discounts);
    }

    static Map<String, Object> discount(CatalogTestApi api, CatalogTestApi.Actor admin, String targetType,
            UUID targetId, String kind, String value, LocalDate startsOn) throws Exception {
        return DiscountTestApi.successful(api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(
                UUID.randomUUID(), targetType, targetId, kind, value, startsOn, null)), 201);
    }

    /** An active equipment Product priced at {@code price} with no MRP. */
    static Map<String, Object> priced(CatalogTestApi api, CatalogTestApi.Actor admin, UUID category, String name,
            String price) throws Exception {
        var draft = CatalogTestApi.draft("EQUIPMENT", category);
        draft.put("name", name + " " + UUID.randomUUID());
        return active(api, admin, api.price(admin, api.createProduct(admin, draft), price, null));
    }

    /** Data rows keyed by their {@code id} cell, in file order. */
    static Map<String, List<String>> rowsById(List<List<String>> rows) {
        Map<String, List<String>> byId = new LinkedHashMap<>();
        for (var row : rows.subList(1, rows.size())) assertThat(byId.put(row.getFirst(), row)).isNull();
        return byId;
    }

    static Map<String, Map<String, Object>> byId(List<Map<String, Object>> items) {
        Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
        for (var item : items) byId.put((String) item.get("id"), item);
        return byId;
    }

    /** Every cell with a value in every row of the first sheet is a string cell, including the derived numbers. */
    static void assertStringCells(byte[] xlsx) throws Exception {
        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(xlsx))) {
            assertThat(workbook.getFirstSheet().read()).allSatisfy(row -> assertThat(row.stream()
                    .filter(cell -> cell != null && cell.getValue() != null).map(Cell::getType))
                    .containsOnly(CellType.STRING));
        }
    }

    private static String fileName(HttpResponse<byte[]> response) {
        assertThat(response.statusCode()).isEqualTo(200);
        String disposition = response.headers().firstValue("Content-Disposition").orElseThrow();
        assertThat(disposition).startsWith("attachment; filename=\"").endsWith("\"");
        return disposition.substring("attachment; filename=\"".length(), disposition.length() - 1);
    }

    private static Map<String, Object> active(CatalogTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> product) throws Exception {
        return api.edit(admin, product, Map.of("active", true));
    }

    private static Map<String, Object> medicine(UUID category, String mark, String key) {
        var draft = CatalogTestApi.draft("MEDICINE", category);
        draft.put("name", "Derived " + key.toUpperCase() + " " + mark);
        return draft;
    }

    private static Map<String, Object> equipment(UUID category, String mark, String key) {
        var draft = CatalogTestApi.draft("EQUIPMENT", category);
        draft.put("name", "Derived " + key.toUpperCase() + " " + mark);
        draft.put("manufacturer", "Synthetic Devices");
        return draft;
    }
}
