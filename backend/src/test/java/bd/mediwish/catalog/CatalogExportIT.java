package bd.mediwish.catalog;

import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.CsvRecord;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** T5 IT-1…IT-9: the export route on the real application and PostgreSQL, files parsed back with real readers. */
@Tag("integration")
@Tag("contract")
class CatalogExportIT {
    static final String EXPORT = "/api/staff/products/export";
    static final String XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    /** The five Ticket 22.01 derived headers, hard-coded from the contract (P1), not read from production code. */
    static final List<String> DERIVED_HEADERS = List.of("derived.effectivePrice", "derived.discountTargetType",
            "derived.discountKind", "derived.discountValue", "derived.discountSaving");
    /** The exchange schema as the contract states it: the 15 stored columns, then the five derived ones. */
    static final List<String> HEADER_NAMES = Stream.concat(Stream.of("id", "version", "kind", "name",
            "brandName", "genericName", "dosageForm", "manufacturer", "category", "saleUnit", "description",
            "requireValidation", "active", "sellingPrice", "mrp"), DERIVED_HEADERS.stream()).toList();
    /** Zero-based index of the first derived column; columns before it are the stored ones. */
    static final int DERIVED = 15;

    @Test
    @Tag("sanity")
    void adminCsvHasTheContractHeadersBomAndOneRowPerProductInNameOrder() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            var products = new ArrayList<>(threeProducts(api, admin));
            UUID twins = id(api.category(admin, "Twin category"));
            // Names equal ignoring case: lower(name) ties, so the id tie-breaker decides, whatever the collation.
            products.add(named(api, admin, twins, "Delta twin", false));
            products.add(named(api, admin, twins, "delta twin", false));
            products.sort(Comparator.comparing((Map<String, Object> product) ->
                    ((String) product.get("name")).toLowerCase(Locale.ROOT))
                    .thenComparing(product -> (String) product.get("id")));
            var response = api.download(admin, EXPORT + "?format=csv");

            assertFile(response, "csv");
            assertThat(Arrays.copyOf(response.body(), 3)).containsExactly(0xEF, 0xBB, 0xBF);
            var rows = csv(response.body());
            assertThat(rows.getFirst()).isEqualTo(CatalogExportRows.HEADERS).isEqualTo(HEADER_NAMES);
            List<List<String>> expected = new ArrayList<>();
            for (var product : products) expected.add(expectedRow(api.get(admin, product.get("id"))));
            // Created out of name order; the file follows lower(name), proving the route is not GET /{id}.
            assertThat(rows.subList(1, rows.size())).containsExactlyElementsOf(expected);
        }
    }

    @Test
    void adminXlsxHoldsTheSameRowsAsStringCellsInTheProductsSheet() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            var products = threeProducts(api, admin);
            var response = api.download(admin, EXPORT + "?format=xlsx");

            assertFile(response, "xlsx");
            try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(response.body()))) {
                var sheet = workbook.getFirstSheet();
                assertThat(sheet.getName()).isEqualTo("Products");
                assertThat(sheet.read()).allSatisfy(row -> assertThat(row.stream()
                        .filter(cell -> cell != null && cell.getValue() != null).map(Cell::getType))
                        .containsOnly(CellType.STRING));
            }
            var rows = xlsx(response.body());
            assertThat(rows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
            List<List<String>> expected = new ArrayList<>();
            for (var product : products) expected.add(expectedRow(api.get(admin, product.get("id"))));
            assertThat(rows.subList(1, rows.size())).containsExactlyElementsOf(expected);
        }
    }

    @Test
    void formulaTextIsGuardedOnceInCsvAndRawInXlsxWithQuotesAndLineBreaksInOneCell() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "=Escaping category"));
            var draft = CatalogTestApi.draft("EQUIPMENT", category);
            String description = "'He said \"x\", then\r\nleft";
            draft.put("name", "=1+1");
            draft.put("brandName", "+A");
            draft.put("manufacturer", "@B");
            draft.put("saleUnit", "-C");
            draft.put("description", description);
            var product = api.createProduct(admin, draft);
            assertThat(product).containsEntry("description", description);

            var csvRows = csv(api.download(admin, EXPORT + "?format=csv").body());
            assertThat(csvRows).hasSize(2);
            var csvRow = csvRows.get(1);
            assertThat(csvRow.get(CatalogImportRules.NAME)).isEqualTo("'=1+1");
            assertThat(csvRow.get(CatalogImportRules.BRAND)).isEqualTo("'+A");
            assertThat(csvRow.get(CatalogImportRules.MANUFACTURER)).isEqualTo("'@B");
            assertThat(csvRow.get(CatalogImportRules.CATEGORY)).isEqualTo("'=Escaping category");
            assertThat(csvRow.get(CatalogImportRules.SALE_UNIT)).isEqualTo("'-C");
            assertThat(csvRow.get(CatalogImportRules.DESCRIPTION)).isEqualTo("'" + description);
            // The 15 stored columns, then five empty derived cells: the Product is unpriced.
            assertThat(csvRow).hasSize(20);
            assertThat(csvRow.subList(DERIVED, 20)).containsOnly("");

            var xlsxRows = xlsx(api.download(admin, EXPORT + "?format=xlsx").body());
            assertThat(xlsxRows).hasSize(2);
            assertThat(xlsxRows.get(1)).isEqualTo(expectedRow(api.get(admin, product.get("id"))));
            assertThat(xlsxRows.get(1).get(CatalogImportRules.NAME)).isEqualTo("=1+1");
            assertThat(xlsxRows.get(1).get(CatalogImportRules.CATEGORY)).isEqualTo("=Escaping category");
            assertThat(xlsxRows.get(1).get(CatalogImportRules.DESCRIPTION)).isEqualTo(description);
        }
    }

    @Test
    void everyFilterExportsExactlyTheIdsTheStaffListReturns() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            UUID first = id(api.category(admin, "Filter category one"));
            UUID second = id(api.category(admin, "Filter category two"));
            var literal = named(api, admin, first, "Pack 100%_ strength", true);
            named(api, admin, first, "Pack 100 any strength", false);
            api.edit(admin, api.price(admin, named(api, admin, first, "Active reviewed", true), "10.00", null),
                    Map.of("active", true));
            api.price(admin, named(api, admin, second, "Inactive priced", false), "20.00", null);
            api.edit(admin, api.price(admin, named(api, admin, second, "Active plain", false), "30.00", null),
                    Map.of("active", true));
            named(api, admin, second, "Needs price reviewed", true);

            String literalQuery = "q=" + URLEncoder.encode("100%_", StandardCharsets.UTF_8);
            assertThat(listIds(api, admin, literalQuery)).containsExactly((String) literal.get("id"));
            var all = listIds(api, admin, "");
            assertThat(all).hasSize(6);
            assertThat(listIds(api, admin, "reviewRequired=false")).isEqualTo(all);
            for (String filter : List.of(literalQuery, "categoryId=" + first, "categoryId=" + second,
                    "status=ACTIVE", "status=INACTIVE", "status=NEEDS_PRICE", "reviewRequired=true",
                    "reviewRequired=false", "page=1&size=1",
                    "categoryId=" + first + "&status=ACTIVE&reviewRequired=true",
                    "q=pack&categoryId=" + first + "&status=NEEDS_PRICE")) {
                // page and size are not export parameters: that export still holds every Product.
                var listed = filter.startsWith("page=") ? all : listIds(api, admin, filter);
                assertThat(listed).as(filter).isNotEmpty();
                for (String format : List.of("csv", "xlsx")) {
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format + "&" + filter).body());
                    assertThat(rows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
                    assertThat(ids(rows)).as(format + " " + filter).containsExactlyElementsOf(listed);
                }
            }
        }
    }

    @Test
    void aFilterMatchingNothingExportsOnlyTheHeaderRow() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            threeProducts(api, admin);
            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format + "&q=no-such-product");
                assertFile(response, format);
                assertThat(parse(format, response.body())).containsExactly(CatalogExportRows.HEADERS);
            }
        }
    }

    @Test
    void moreThanTwoBatchesExportEveryProductOnceInOrder() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Bulk category"));
            // 300 Products share each name, so ties span the 500-row batch boundaries and the id decides.
            insertProducts(api, category, 1_201, "'Bulk product ' || lpad((n / 300)::text, 5, '0')");
            List<String> expected = api.database().query(
                    "SELECT id FROM products ORDER BY lower(name), id", row -> row.getString(1));
            assertThat(expected).hasSize(1_201);
            for (String format : List.of("csv", "xlsx")) {
                var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                assertThat(ids(rows)).as(format).hasSize(1_201).doesNotHaveDuplicates()
                        .containsExactlyElementsOf(expected);
            }
        }
    }

    @Test
    void moderatorReceivesTheSameRowsAsAdmin() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            threeProducts(api, admin);
            for (String format : List.of("csv", "xlsx")) {
                var asAdmin = api.download(admin, EXPORT + "?format=" + format);
                var asModerator = api.download(moderator, EXPORT + "?format=" + format);
                assertFile(asModerator, format);
                assertThat(parse(format, asModerator.body())).hasSize(4).isEqualTo(parse(format, asAdmin.body()));
            }
        }
    }

    @Test
    @Tag("sanity")
    void invalidFormatOrFiltersReturnTheBoundedInvalidRequestEnvelope() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            for (String query : List.of("", "?format=", "?format=pdf", "?format=CSV", "?format=csv%20",
                    "?format=csv&q=" + "a".repeat(101), "?format=csv&categoryId=x", "?format=xlsx&status=SOLD",
                    "?format=csv&reviewRequired=yes")) {
                var response = api.send("GET", EXPORT + query, admin, null);
                assertError(response, 400, "INVALID_REQUEST");
                assertThat(response.headers().firstValue("Content-Disposition")).as(query).isEmpty();
            }
        }
    }

    /**
     * IT-9, updated by Ticket 22.01: the stored {@code sellingPrice} and {@code mrp} stay the stored values, and the
     * Discount shows only in the derived columns.
     */
    @Test
    void anActiveDiscountLeavesTheStoredSellingPriceAndColumnsUnchanged() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Discount export category"));
            var product = api.edit(admin, api.price(admin, api.medicine(admin, category), "11.50", "12.00"),
                    Map.of("active", true));
            var discount = api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(
                    UUID.randomUUID(), "PRODUCT", id(product), "PERCENTAGE", "10", DiscountTestApi.TODAY, null));
            assertThat(discount.statusCode()).isEqualTo(201);
            // Positive control: the Discount is active and changes the derived price the list shows.
            assertThat(api.get(admin, product.get("id"))).containsEntry("sellingPrice", "11.50")
                    .containsEntry("effectivePrice", "10.35");

            for (String format : List.of("csv", "xlsx")) {
                var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                assertThat(rows.getFirst()).isEqualTo(HEADER_NAMES).hasSize(20);
                assertThat(rows.get(1)).hasSize(20).startsWith((String) product.get("id"));
                assertThat(rows.get(1).subList(0, DERIVED))
                        .isEqualTo(storedRow(api.get(admin, product.get("id"))));
                assertThat(rows.get(1).get(CatalogImportRules.PRICE)).isEqualTo("11.50");
                assertThat(rows.get(1).get(CatalogImportRules.MRP)).isEqualTo("12.00");
                // 11.50 × 10 % = 1.15; hard-coded, not computed.
                assertThat(rows.get(1).subList(DERIVED, 20))
                        .containsExactly("10.35", "PRODUCT", "PERCENTAGE", "10", "1.15");
            }
        }
    }

    static CatalogTestApi start() throws Exception {
        var api = CatalogTestApi.start(3, MovableDiscountCalendar.class);
        try {
            api.application().bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
            return api;
        } catch (Exception failure) {
            api.close();
            throw failure;
        }
    }

    /** Created out of name order: an inactive priced Product, an unpriced equipment and a priced active medicine. */
    static List<Map<String, Object>> threeProducts(CatalogTestApi api, CatalogTestApi.Actor admin) throws Exception {
        UUID category = id(api.category(admin, "Export category " + UUID.randomUUID()));
        var inactive = api.equipment(admin, category);
        inactive = api.price(admin, api.edit(admin, inactive, Map.of("name", "Gamma inactive")), "5.00", null);
        var unpriced = api.equipment(admin, category);
        unpriced = api.edit(admin, unpriced, Map.of("name", "beta unpriced"));
        var medicine = CatalogTestApi.draft("MEDICINE", category);
        medicine.put("name", "Alpha medicine");
        medicine.put("brandName", "Alphabrand");
        medicine.put("manufacturer", "Synthetic Labs");
        medicine.put("description", "Synthetic description, with a comma");
        medicine.put("requireValidation", true);
        var active = api.price(admin, api.createProduct(admin, medicine), "11.50", "12.00");
        active = api.edit(admin, active, Map.of("active", true));
        assertThat(active).containsEntry("sellingPrice", "11.50").containsEntry("mrp", "12.00");
        return List.of(active, unpriced, inactive);
    }

    static Map<String, Object> named(CatalogTestApi api, CatalogTestApi.Actor admin, UUID category, String name,
            boolean requireValidation) throws Exception {
        var draft = CatalogTestApi.draft("EQUIPMENT", category);
        draft.put("name", name);
        draft.put("requireValidation", requireValidation);
        return api.createProduct(admin, draft);
    }

    /** Synthetic equipment straight into PostgreSQL, named so name order equals insertion order. */
    static void insertProducts(CatalogTestApi api, UUID category, int count) throws Exception {
        insertProducts(api, category, count, "'Bulk product ' || lpad(n::text, 5, '0')");
    }

    /** The same with a fixed, test-owned SQL name expression over the series value {@code n}. */
    static void insertProducts(CatalogTestApi api, UUID category, int count, String nameSql) throws Exception {
        api.database().update("""
                INSERT INTO products (id, kind, name, sale_unit, description, category_id, active,
                    require_validation, version, created_at, updated_at)
                SELECT gen_random_uuid(), 'EQUIPMENT', %s, '1 piece',
                    'Synthetic bulk description ' || n, ?, false, false, 0, now(), now()
                FROM generate_series(1, ?) n
                """.formatted(nameSql), category, count);
    }

    /**
     * Ticket 22.01 priced variant (IT-D5, Q-1, Q-2, R-D5): the same synthetic equipment, priced at {@code price} with no
     * MRP, so {@code CurrentPrices} really prices it. Inactive, so the public catalog is untouched.
     */
    static void insertPricedProducts(CatalogTestApi api, UUID category, int count, String nameSql, String price)
            throws Exception {
        api.database().update("""
                INSERT INTO products (id, kind, name, sale_unit, description, category_id, selling_price, active,
                    require_validation, version, created_at, updated_at)
                SELECT gen_random_uuid(), 'EQUIPMENT', %s, '1 piece',
                    'Synthetic bulk description ' || n, ?, ?, false, false, 0, now(), now()
                FROM generate_series(1, ?) n
                """.formatted(nameSql), category, new java.math.BigDecimal(price), count);
    }

    /** The exported cells for a Product, from its staff detail view (unguarded, as XLSX stores them). */
    static List<String> expectedRow(Map<String, Object> view) {
        var row = new ArrayList<>(storedRow(view));
        row.addAll(derivedOf(view));
        return List.copyOf(row);
    }

    /** The 15 stored cells for a Product, from its staff detail view (unguarded): the Ticket 22 row. */
    static List<String> storedRow(Map<String, Object> view) {
        return List.of(text(view.get("id")), text(view.get("version")), text(view.get("kind")), text(view.get("name")),
                text(view.get("brandName")), text(view.get("genericName")), text(view.get("dosageForm")),
                text(view.get("manufacturer")), text(view.get("categoryName")), text(view.get("saleUnit")),
                text(view.get("description")), text(view.get("requireValidation")), text(view.get("active")),
                text(view.get("sellingPrice")), text(view.get("mrp")));
    }

    /**
     * The five derived cells of a staff list item or detail view: {@code effectivePrice} and the {@code
     * appliedDiscount} target type, kind, value and saving, each empty where the API shows null (contract 4.2).
     */
    static List<String> derivedOf(Map<String, Object> view) {
        var applied = (Map<?, ?>) view.get("appliedDiscount");
        if (applied == null) return List.of(text(view.get("effectivePrice")), "", "", "", "");
        return List.of(text(view.get("effectivePrice")), text(applied.get("targetType")), text(applied.get("kind")),
                text(applied.get("value")), text(applied.get("saving")));
    }

    /** The section 4.3 success headers, with Tomcat's optional space before {@code charset}. */
    static void assertFile(HttpResponse<byte[]> response, String format) {
        assertThat(response.statusCode()).isEqualTo(200);
        var headers = response.headers();
        assertThat(headers.firstValue("Content-Type")).hasValueSatisfying(type -> assertThat(type)
                .matches("csv".equals(format) ? "text/csv; ?charset=UTF-8" : XLSX_TYPE));
        assertThat(headers.allValues("Content-Disposition"))
                .containsExactly("attachment; filename=\"medi-wish-catalog-20200115." + format + "\"");
        assertThat(headers.allValues("Content-Length")).containsExactly(Integer.toString(response.body().length));
        assertThat(headers.allValues("X-Content-Type-Options")).containsExactly("nosniff");
    }

    static List<List<String>> parse(String format, byte[] bytes) throws IOException {
        return "csv".equals(format) ? csv(bytes) : xlsx(bytes);
    }

    static List<List<String>> csv(byte[] bytes) throws IOException {
        try (CsvReader<CsvRecord> reader = CsvReader.builder().detectBomHeader(true)
                .ofCsvRecord(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            return reader.stream().map(CsvRecord::getFields).toList();
        }
    }

    /** Every sheet row as 20 strings; a cell without a value reads as empty, like an empty CSV field. */
    static List<List<String>> xlsx(byte[] bytes) throws IOException {
        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(bytes))) {
            List<List<String>> rows = new ArrayList<>();
            for (var row : workbook.getFirstSheet().read()) {
                assertThat(row.getCellCount()).isLessThanOrEqualTo(CatalogExportRows.HEADERS.size());
                List<String> cells = new ArrayList<>();
                for (int column = 0; column < CatalogExportRows.HEADERS.size(); column++) {
                    Cell cell = column < row.getCellCount() ? row.getCell(column) : null;
                    cells.add(cell == null || cell.getValue() == null ? "" : cell.asString());
                }
                rows.add(cells);
            }
            return rows;
        }
    }

    static List<String> ids(List<List<String>> rows) {
        return rows.subList(1, rows.size()).stream().map(List::getFirst).toList();
    }

    static List<String> listIds(CatalogTestApi api, CatalogTestApi.Actor actor, String filter) throws Exception {
        return listItems(api, actor, filter).stream().map(item -> (String) item.get("id")).toList();
    }

    /** Every staff list item for the filter, across all pages, in list order. */
    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> listItems(CatalogTestApi api, CatalogTestApi.Actor actor, String filter)
            throws Exception {
        List<Map<String, Object>> found = new ArrayList<>();
        for (int page = 0; ; page++) {
            var response = api.send("GET", "/api/staff/products?size=50&page=" + page + "&" + filter, actor, null);
            assertThat(response.statusCode()).isEqualTo(200);
            var body = json(response);
            var items = (List<?>) body.get("items");
            for (Object item : items) found.add((Map<String, Object>) item);
            long total = ((Number) body.get("totalItems")).longValue();
            if (found.size() >= total) return found;
            assertThat(items).as("page %d ended the list at %d of %d ids", page, found.size(), total).isNotEmpty();
        }
    }

    static UUID id(Map<String, Object> object) { return UUID.fromString((String) object.get("id")); }

    private static String text(Object value) { return value == null ? "" : value.toString(); }
}
