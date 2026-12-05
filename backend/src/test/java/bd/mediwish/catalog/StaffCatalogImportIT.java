package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.CatalogImportTestApi.xlsx;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** T5 (I1): catalog import through real multipart HTTP and PostgreSQL, with the earlier catalog stories. */
@Tag("integration")
@Tag("contract")
class StaffCatalogImportIT {
    @Test
    void moderatorPreviewsAppliesAndReplaysCsvAndXlsxThenAdminPricesAndRestartKeepsTheReplay() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "Import IT " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            var p1 = api.edit(admin, api.price(admin, api.medicine(admin, categoryId), "11.50", "12.00"),
                    Map.of("active", true));
            String p1Id = (String) p1.get("id");

            // 1-2. Preview changes nothing.
            byte[] file = csv(List.of(createRow("MEDICINE", "Imported medicine A", category),
                    createRow("EQUIPMENT", "Imported equipment B", category),
                    updateRow(p1, Map.of("name", "P1 renamed by CSV", "sellingPrice", "9.00"))));
            var before = imports.counts();
            var preview = report(imports.preview(moderator, "catalog.csv", file));
            assertThat(preview).isEqualTo(expected(false, 3, 2, 1, 0, 1));
            assertThat(imports.counts()).isEqualTo(before);

            // 3. Apply: Moderator's price cell ignored; new Products need a price; audit carries actor and request id.
            UUID i1 = UUID.randomUUID();
            var applied = imports.apply(moderator, i1, "catalog.csv", file);
            var appliedReport = report(applied);
            assertThat(appliedReport).isEqualTo(expected(true, 3, 2, 1, 0, 1));
            String requestId = applied.headers().firstValue("X-Request-ID").orElseThrow();
            assertThat(api.get(admin, p1Id)).containsEntry("name", "P1 renamed by CSV")
                    .containsEntry("sellingPrice", "11.50").containsEntry("mrp", "12.00")
                    .containsEntry("status", "ACTIVE").containsEntry("version", 3);
            for (String name : List.of("Imported medicine A", "Imported equipment B")) {
                UUID id = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class, name);
                assertThat(api.get(admin, id)).containsEntry("status", "NEEDS_PRICE").containsEntry("active", false)
                        .containsEntry("sellingPrice", null).containsEntry("categoryId", categoryId.toString());
            }
            assertThat(api.database().query("SELECT change_type, actor_user_id FROM product_changes "
                    + "WHERE request_id = ? ORDER BY change_type", row -> row.getString(1) + "/" + row.getObject(2),
                    requestId)).containsExactly("CATALOG_UPDATED/" + moderator.userId(),
                    "CREATED/" + moderator.userId(), "CREATED/" + moderator.userId());
            assertThat(api.database().query("SELECT request_id, actor_user_id, created_count, updated_count, "
                    + "unchanged_count, price_cells_ignored, derived_cells_ignored FROM catalog_imports WHERE id = ?",
                    row -> List.of(row.getString(1), row.getObject(2), row.getInt(3), row.getInt(4), row.getInt(5),
                            row.getInt(6), row.getInt(7)), i1))
                    .containsExactly(List.of(requestId, moderator.userId(), 2, 1, 0, 1, 0));
            var afterApply = imports.counts();
            assertThat(afterApply).isEqualTo(List.of(before.get(0) + 2, before.get(1) + 3, before.get(2) + 1));

            // 4. Same id and bytes: the stored result, nothing runs again.
            assertThat(report(imports.apply(moderator, i1, "catalog.csv", file))).isEqualTo(appliedReport);
            assertThat(imports.counts()).isEqualTo(afterApply);

            // 5. Same id with other bytes; same bytes with a new id.
            byte[] other = csv(List.of(createRow("EQUIPMENT", "Other file", category)));
            assertError(imports.apply(moderator, i1, "catalog.csv", other), 409, "ID_CONFLICT");
            assertError(imports.apply(moderator, UUID.randomUUID(), "catalog.csv", file), 409,
                    "IMPORT_ALREADY_APPLIED");
            assertThat(imports.counts()).isEqualTo(afterApply);

            // 6. The same rows as XLSX give the same outcome.
            p1 = api.get(admin, p1Id);
            byte[] workbook = xlsx(List.of(createRow("MEDICINE", "Imported medicine C", category),
                    createRow("EQUIPMENT", "Imported equipment D", category),
                    updateRow(p1, Map.of("name", "P1 renamed by XLSX", "sellingPrice", "9.00"))));
            assertThat(report(imports.preview(moderator, "catalog.XLSX", workbook))).isEqualTo(preview);
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "catalog.XLSX", workbook)))
                    .isEqualTo(appliedReport);
            assertThat(api.get(admin, p1Id)).containsEntry("name", "P1 renamed by XLSX")
                    .containsEntry("sellingPrice", "11.50");
            var afterXlsx = imports.counts();
            assertThat(afterXlsx).isEqualTo(List.of(afterApply.get(0) + 2, afterApply.get(1) + 3,
                    afterApply.get(2) + 1));

            // 7. A mixed file is all or nothing, with exact row, column and code.
            byte[] mixed = csv(List.of(createRow("EQUIPMENT", "Mixed valid", category),
                    with(createRow("MEDICINE", "Mixed no unit", category), "saleUnit", ""),
                    createRow("EQUIPMENT", "Mixed unknown category", "No such category " + UUID.randomUUID())));
            var mixedReport = report(imports.apply(moderator, UUID.randomUUID(), "mixed.csv", mixed));
            assertThat(mixedReport).containsEntry("applied", false).containsEntry("rows", 3)
                    .containsEntry("created", 1).containsEntry("problemRows", 2);
            assertThat(mixedReport.get("problems")).isEqualTo(List.of(
                    problem(3, "saleUnit", "REQUIRED", "Mixed no unit"),
                    problem(4, "category", "UNKNOWN_CATEGORY", "Mixed unknown category")));
            assertThat(imports.counts()).isEqualTo(afterXlsx);

            // 8. An Admin XLSX prices and activates a new Product.
            byte[] priced = xlsx(List.of(with(with(with(createRow("EQUIPMENT", "Admin priced import", category),
                    "sellingPrice", "25.00"), "mrp", "30.00"), "active", "true")));
            UUID pricedImport = UUID.randomUUID();
            var pricedResponse = imports.apply(admin, pricedImport, "priced.xlsx", priced);
            assertThat(report(pricedResponse)).isEqualTo(expected(true, 1, 1, 0, 0, 0));
            UUID pricedId = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Admin priced import");
            // Every history row names the Admin and carries the request's correlation id, as the import row does.
            String pricedRequest = pricedResponse.headers().firstValue("X-Request-ID").orElseThrow();
            assertThat(api.database().single("SELECT request_id FROM catalog_imports WHERE id = ?", String.class,
                    pricedImport)).isEqualTo(pricedRequest);
            assertThat(api.database().query("SELECT change_type, actor_user_id, request_id FROM product_changes "
                    + "WHERE product_id = ?", row -> List.of(row.getString(1), row.getObject(2, UUID.class),
                    row.getString(3)), pricedId))
                    .containsExactlyInAnyOrder(List.of("CREATED", admin.userId(), pricedRequest),
                            List.of("PRICE_CHANGED", admin.userId(), pricedRequest),
                            List.of("ACTIVATED", admin.userId(), pricedRequest));
            var pricedView = api.get(admin, pricedId);
            assertThat(pricedView).containsEntry("status", "ACTIVE").containsEntry("sellingPrice", "25.00")
                    .containsEntry("mrp", "30.00");
            assertThat(changeTypes(pricedView)).containsExactlyInAnyOrder("CREATED", "PRICE_CHANGED", "ACTIVATED");

            // 9. After a restart the first import is still a replay.
            var beforeRestart = imports.counts();
            api.application().restart();
            assertThat(report(imports.apply(moderator, i1, "catalog.csv", file))).isEqualTo(appliedReport);
            assertThat(imports.counts()).isEqualTo(beforeRestart);
        }
    }

    @Test
    void updateOnlyFileMayBeImportedTwice() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            String category = "Update only " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(moderator, category).get("id"));
            var a = api.medicine(moderator, categoryId);
            var b = api.equipment(moderator, categoryId);
            byte[] file = csv(List.of(updateRow(a, Map.of("brandName", "Brand A")),
                    updateRow(b, Map.of("description", "Line one\nLine two"))));
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "update.csv", file)))
                    .isEqualTo(expected(true, 2, 0, 2, 0, 0));
            var afterFirst = imports.counts();
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "update.csv", file)))
                    .isEqualTo(expected(true, 2, 0, 0, 2, 0));
            assertThat(imports.counts()).isEqualTo(List.of(afterFirst.get(0), afterFirst.get(1), afterFirst.get(2) + 1));
            assertThat(api.get(moderator, a.get("id"))).containsEntry("brandName", "Brand A").containsEntry("version", 1);
            assertThat(api.get(moderator, b.get("id"))).containsEntry("description", "Line one\nLine two");
        }
    }

    @Test
    void categoryMoveChangesTheApplicableCategoryDiscount() throws Exception {
        try (var imports = CatalogImportTestApi.start(MovableDiscountCalendar.class)) {
            var api = imports.catalog;
            api.application().bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            UUID from = UUID.fromString((String) api.category(admin, "Discount from " + UUID.randomUUID()).get("id"));
            String toName = "Discount to " + UUID.randomUUID();
            UUID to = UUID.fromString((String) api.category(admin, toName).get("id"));
            assertThat(api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(UUID.randomUUID(),
                    "CATEGORY", to, "PERCENTAGE", "10", DiscountTestApi.TODAY, null)).statusCode()).isEqualTo(201);
            var product = api.edit(admin, api.price(admin, api.equipment(admin, from), "100.00", null),
                    Map.of("active", true));
            String pricePath = "/api/products/" + product.get("id") + "/price";
            assertThat(json(api.send("GET", pricePath, (CatalogTestApi.Actor) null, null)))
                    .containsEntry("price", "100.00");
            long discounts = api.database().single("SELECT count(*) FROM discounts", Long.class);
            long discountChanges = api.database().single("SELECT count(*) FROM discount_changes", Long.class);

            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "move.csv",
                    csv(List.of(updateRow(product, Map.of("category", toName.toUpperCase())))))))
                    .isEqualTo(expected(true, 1, 0, 1, 0, 0));
            var price = json(api.send("GET", pricePath, (CatalogTestApi.Actor) null, null));
            assertThat(price).containsEntry("sellingPrice", "100.00").containsEntry("price", "90.00")
                    .containsEntry("discount", Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "10"));
            assertThat(api.get(admin, product.get("id"))).containsEntry("categoryId", to.toString())
                    .containsEntry("sellingPrice", "100.00");
            assertThat(api.database().single("SELECT count(*) FROM discounts", Long.class)).isEqualTo(discounts);
            assertThat(api.database().single("SELECT count(*) FROM discount_changes", Long.class))
                    .isEqualTo(discountChanges);
        }
    }

    @Test
    void importedActiveProductIsOnThePublicCatalog() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            String category = "Public import " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            byte[] file = csv(List.of(
                    with(with(createRow("MEDICINE", "Public imported medicine", category), "sellingPrice", "42.00"),
                            "active", "true"),
                    createRow("EQUIPMENT", "Unpriced imported equipment", category)));
            assertThat(report(imports.apply(admin, UUID.randomUUID(), "public.csv", file)))
                    .isEqualTo(expected(true, 2, 2, 0, 0, 0));
            UUID active = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Public imported medicine");
            UUID unpriced = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Unpriced imported equipment");
            var publicView = api.send("GET", "/api/products/" + active, (CatalogTestApi.Actor) null, null);
            assertThat(publicView.statusCode()).isEqualTo(200);
            assertThat(json(publicView)).containsEntry("name", "Public imported medicine");
            var listed = api.send("GET", "/api/categories/" + categoryId + "/products", (CatalogTestApi.Actor) null, null);
            assertThat(listed.statusCode()).isEqualTo(200);
            assertThat(listed.body()).contains(active.toString()).doesNotContain(unpriced.toString());
            assertError(api.send("GET", "/api/products/" + unpriced, (CatalogTestApi.Actor) null, null), 404,
                    "NOT_FOUND");
            assertError(api.send("GET", "/api/products/" + unpriced + "/price", (CatalogTestApi.Actor) null, null),
                    404, "NOT_FOUND");
        }
    }

    @Test
    void oversizeFileIsRefused() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var admin = imports.catalog.actor("ADMIN");
            byte[] oversize = new byte[3 * 1024 * 1024 + 512 * 1024];
            java.util.Arrays.fill(oversize, (byte) 'a');
            var before = imports.counts();
            assertError(imports.preview(admin, "large.csv", oversize), 400, "INVALID_REQUEST");
            assertError(imports.apply(admin, UUID.randomUUID(), "large.csv", oversize), 400, "INVALID_REQUEST");
            assertThat(imports.counts()).isEqualTo(before);
        }
    }

    @Test
    void errorShapes() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var customer = api.actor("CUSTOMER");
            String category = "Errors " + UUID.randomUUID();
            api.category(admin, category);
            byte[] valid = csv(List.of(createRow("EQUIPMENT", "Error shape product", category)));
            assertError(imports.preview(null, "valid.csv", valid), 401, "AUTHENTICATION_REQUIRED");
            assertError(imports.apply(null, UUID.randomUUID(), "valid.csv", valid), 401, "AUTHENTICATION_REQUIRED");
            assertError(imports.preview(customer, "valid.csv", valid), 403, "ACCESS_DENIED");
            assertError(imports.apply(customer, UUID.randomUUID(), "valid.csv", valid), 403, "ACCESS_DENIED");
            assertError(imports.preview(admin, "", valid), 400, "INVALID_REQUEST");
            assertError(imports.preview(admin, "valid.txt", valid), 400, "IMPORT_FILE_INVALID");
            assertError(imports.preview(admin, "valid.xlsx", valid), 400, "IMPORT_FILE_INVALID");
            assertError(imports.preview(admin, "columns.csv",
                    ImportFixtures.csv(ImportFixtures.headerLine() + ",effectivePrice")), 400, "IMPORT_COLUMNS_INVALID");
            var many = new ArrayList<Map<String, String>>();
            for (int i = 0; i < 1_001; i++) many.add(createRow("EQUIPMENT", "Row " + i, category));
            assertError(imports.preview(admin, "many.csv", csv(many)), 400, "IMPORT_TOO_MANY_ROWS");
            assertThat(report(imports.apply(admin, UUID.randomUUID(), "valid.csv", valid))).containsEntry("applied", true);
            assertError(imports.apply(admin, UUID.randomUUID(), "valid.csv", valid), 409, "IMPORT_ALREADY_APPLIED");
        }
    }

    /** A problem-free report of a file without derived columns: {@code derivedCellsIgnored} is 0 (Ticket 22.01). */
    static Map<String, Object> expected(boolean applied, int rows, int created, int updated, int unchanged,
            int priceCellsIgnored) {
        return expected(applied, rows, created, updated, unchanged, priceCellsIgnored, 0);
    }

    /** A problem-free report with all nine keys, including Ticket 22.01's {@code derivedCellsIgnored}. */
    static Map<String, Object> expected(boolean applied, int rows, int created, int updated, int unchanged,
            int priceCellsIgnored, int derivedCellsIgnored) {
        var report = new LinkedHashMap<String, Object>();
        report.put("applied", applied);
        report.put("rows", rows);
        report.put("created", created);
        report.put("updated", updated);
        report.put("unchanged", unchanged);
        report.put("priceCellsIgnored", priceCellsIgnored);
        report.put("derivedCellsIgnored", derivedCellsIgnored);
        report.put("problemRows", 0);
        report.put("problems", List.of());
        return report;
    }

    static Map<String, Object> problem(int row, String column, String code, String product) {
        var problem = new LinkedHashMap<String, Object>();
        problem.put("row", row);
        problem.put("column", column);
        problem.put("code", code);
        problem.put("product", product);
        return problem;
    }

    static Map<String, String> with(Map<String, String> row, String column, String value) {
        var copy = new LinkedHashMap<>(row);
        copy.put(column, value);
        return copy;
    }

    @SuppressWarnings("unchecked")
    static List<String> changeTypes(Map<String, Object> product) {
        return ((List<Map<String, Object>>) product.get("history")).stream()
                .map(row -> (String) row.get("changeType")).toList();
    }
}
