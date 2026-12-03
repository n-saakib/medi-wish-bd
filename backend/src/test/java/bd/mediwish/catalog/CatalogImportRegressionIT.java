package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.UnaryOperator;

import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.StaffCatalogImportIT.problem;
import static bd.mediwish.catalog.StaffCatalogImportIT.with;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** T6 (R1): imports obey the single-edit rules, ignore Moderator prices, refuse file hazards and log nothing private. */
@Tag("integration")
@Tag("regression")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class CatalogImportRegressionIT {
    @Test
    void importRowsAreRefusedExactlyWhereTheEquivalentSingleEditIsRefused() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "R1 " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            String inactiveName = "R1 inactive " + UUID.randomUUID();
            var inactive = api.category(admin, inactiveName);
            assertThat(api.send("PUT", "/api/staff/categories/" + inactive.get("id"), admin,
                    Map.of("name", inactiveName, "active", false, "version", inactive.get("version"))).statusCode())
                    .isEqualTo(200);
            var medicine = api.price(admin, api.medicine(admin, categoryId), "10.00", "12.00");
            var equipment = api.equipment(admin, categoryId);
            String medicinePath = "/api/staff/products/" + medicine.get("id");
            String equipmentPath = "/api/staff/products/" + equipment.get("id");

            // Selling price above MRP (Admin).
            assertError(api.send("PUT", medicinePath + "/pricing", admin,
                    Map.of("sellingPrice", "20.00", "mrp", "15.00", "version", medicine.get("version"))), 400,
                    "INVALID_REQUEST");
            refused(imports, admin, medicine, updateRow(medicine, Map.of("sellingPrice", "20.00", "mrp", "15.00")),
                    "mrp", "PRICE_ABOVE_MRP");
            // Medicine without generic name or dosage form.
            for (String column : List.of("genericName", "dosageForm")) {
                assertError(api.send("PUT", medicinePath, admin,
                        CatalogTestApi.catalogBody(medicine, nullValue(column))), 400, "INVALID_REQUEST");
                refused(imports, moderator, medicine, updateRow(medicine, Map.of(column, "")), column, "REQUIRED");
            }
            // Equipment with a dosage form.
            assertError(api.send("PUT", equipmentPath, admin,
                    CatalogTestApi.catalogBody(equipment, Map.of("dosageForm", "Tablet"))), 400, "INVALID_REQUEST");
            refused(imports, moderator, equipment, updateRow(equipment, Map.of("dosageForm", "Tablet")),
                    "dosageForm", "INVALID");
            // Empty Sale unit.
            assertError(api.send("PUT", equipmentPath, admin,
                    CatalogTestApi.catalogBody(equipment, nullValue("saleUnit"))), 400, "INVALID_REQUEST");
            refused(imports, moderator, equipment, updateRow(equipment, Map.of("saleUnit", " ")), "saleUnit",
                    "REQUIRED");
            // Activating an unpriced Product.
            assertError(api.send("PUT", equipmentPath, moderator,
                    CatalogTestApi.catalogBody(equipment, Map.of("active", true))), 409, "PRICE_REQUIRED");
            refused(imports, moderator, equipment, updateRow(equipment, Map.of("active", "true")), "active",
                    "PRICE_REQUIRED");
            refused(imports, admin, null, with(createRow("EQUIPMENT", "R1 unpriced active", category), "active", "true"),
                    "active", "PRICE_REQUIRED");
            // Moving to an inactive Category.
            assertError(api.send("PUT", equipmentPath, admin,
                    CatalogTestApi.catalogBody(equipment, Map.of("categoryId", inactive.get("id")))), 400,
                    "INVALID_REQUEST");
            refused(imports, moderator, equipment, updateRow(equipment, Map.of("category", inactiveName)), "category",
                    "UNKNOWN_CATEGORY");
            // A Moderator changing a price: 403 on the single edit; ignored by the import.
            assertError(api.send("PUT", medicinePath + "/pricing", moderator,
                    Map.of("sellingPrice", "5.00", "mrp", "6.00", "version", medicine.get("version"))), 403,
                    "ACCESS_DENIED");
            var ignored = report(imports.apply(moderator, UUID.randomUUID(), "price.csv",
                    csv(List.of(updateRow(medicine, Map.of("sellingPrice", "5.00", "mrp", "6.00"))))));
            assertThat(ignored).containsEntry("applied", true).containsEntry("unchanged", 1)
                    .containsEntry("priceCellsIgnored", 1);
            assertThat(api.get(admin, medicine.get("id"))).isEqualTo(medicine);
            assertThat(api.get(admin, equipment.get("id"))).isEqualTo(equipment);
        }
    }

    @Test
    void moderatorHiddenAndFormulaPriceCellsNeverChangePrices() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "Hidden " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            var product = api.price(admin, api.medicine(admin, categoryId), "10.00", "12.00");

            byte[] hidden = CatalogImportTestApi.workbook(List.of(
                    updateRow(product, Map.of("name", "Hidden column rename", "sellingPrice", "1.00", "mrp", "1.00")),
                    with(with(createRow("EQUIPMENT", "Hidden column create", category), "sellingPrice", "3.00"),
                            "mrp", "4.00")))
                    .hiddenColumn(ImportFixtures.HEADER.indexOf("sellingPrice"))
                    .hiddenColumn(ImportFixtures.HEADER.indexOf("mrp")).bytes();
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "hidden.xlsx", hidden)))
                    .containsEntry("applied", true).containsEntry("updated", 1).containsEntry("created", 1)
                    .containsEntry("priceCellsIgnored", 2);
            product = api.get(admin, product.get("id"));
            assertThat(product).containsEntry("name", "Hidden column rename").containsEntry("sellingPrice", "10.00")
                    .containsEntry("mrp", "12.00");
            UUID created = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Hidden column create");
            assertThat(api.get(admin, created)).containsEntry("sellingPrice", null).containsEntry("mrp", null)
                    .containsEntry("status", "NEEDS_PRICE");

            Map<String, Object> formulaRow = new java.util.LinkedHashMap<>(updateRow(product,
                    Map.of("name", "Formula price rename")));
            formulaRow.put("sellingPrice", ImportFixtures.formula("1+1", "2"));
            formulaRow.put("mrp", ImportFixtures.formula("A1*0", "0"));
            byte[] formula = ImportFixtures.xlsx(CatalogImportTestApi.sheet(List.of(formulaRow)));
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "formula.xlsx", formula)))
                    .containsEntry("applied", true).containsEntry("updated", 1).containsEntry("priceCellsIgnored", 1)
                    .containsEntry("problemRows", 0);
            assertThat(api.get(admin, product.get("id"))).containsEntry("name", "Formula price rename")
                    .containsEntry("sellingPrice", "10.00").containsEntry("mrp", "12.00");
            assertThat(api.database().single("SELECT count(*) FROM product_changes WHERE product_id = ? "
                    + "AND change_type = 'PRICE_CHANGED'", Long.class, UUID.fromString((String) product.get("id"))))
                    .isOne();
        }
    }

    @Test
    void roleChangesApplyToTheNextImportRequest() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "Roles " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            byte[] file = csv(List.of(createRow("EQUIPMENT", "Role change product", category)));
            assertThat(report(imports.preview(moderator, "roles.csv", file))).containsEntry("created", 1);
            api.replaceRole(moderator, "CUSTOMER");
            assertError(imports.preview(moderator, "roles.csv", file), 403, "ACCESS_DENIED");
            assertError(imports.apply(moderator, UUID.randomUUID(), "roles.csv", file), 403, "ACCESS_DENIED");

            var product = api.price(admin, api.equipment(admin, categoryId), "10.00", null);
            byte[] priced = csv(List.of(updateRow(product, Map.of("sellingPrice", "8.00"))));
            assertThat(report(imports.preview(admin, "price.csv", priced))).containsEntry("updated", 1)
                    .containsEntry("priceCellsIgnored", 0);
            api.replaceRole(admin, "MODERATOR");
            assertThat(report(imports.apply(admin, UUID.randomUUID(), "price.csv", priced)))
                    .containsEntry("applied", true).containsEntry("updated", 0).containsEntry("unchanged", 1)
                    .containsEntry("priceCellsIgnored", 1);
            assertThat(api.get(admin, product.get("id"))).containsEntry("sellingPrice", "10.00");
        }
    }

    @Test
    void everyFileHazardIsRefusedAndTheServiceStaysReady() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            String category = "Hazard " + UUID.randomUUID();
            api.category(admin, category);
            var rows = List.of(createRow("EQUIPMENT", "Hazard product", category));
            var before = imports.counts();
            var refused = new ArrayList<HttpResponse<String>>();
            for (UnaryOperator<ImportFixtures.Workbook> hazard : XlsxSheetReaderTest.hazards().toList()) {
                byte[] bytes = hazard.apply(CatalogImportTestApi.workbook(rows)).bytes();
                refused.add(imports.preview(admin, "hazard.xlsx", bytes));
                refused.add(imports.apply(admin, UUID.randomUUID(), "hazard.xlsx", bytes));
            }
            byte[] ole2 = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1};
            refused.add(imports.preview(admin, "legacy.xlsx", ole2));
            refused.add(imports.preview(admin, "legacy.xls", ole2));
            refused.add(imports.preview(admin, "zip.csv", CatalogImportTestApi.xlsx(rows)));
            refused.add(imports.preview(admin, "macro.xlsm", CatalogImportTestApi.xlsx(rows)));
            refused.add(imports.preview(admin, "latin1.csv", new byte[] {'i', 'd', (byte) 0xE9, '\r', '\n'}));
            refused.add(imports.preview(admin, "empty.csv", new byte[0]));
            // CSV structure (V-3): an unclosed quote in the last field of the last row, 14 and 16 fields, and a
            // 70,000-character field.
            String row = csvLine(rows.getFirst());
            refused.add(imports.preview(admin, "unclosed.csv",
                    ImportFixtures.csv(ImportFixtures.headerLine(), row + "\"1.00")));
            refused.add(imports.preview(admin, "fourteen.csv",
                    ImportFixtures.csv(ImportFixtures.headerLine(), row.substring(0, row.lastIndexOf(',')))));
            refused.add(imports.preview(admin, "sixteen.csv", ImportFixtures.csv(ImportFixtures.headerLine(), row + ",")));
            refused.add(imports.preview(admin, "long.csv", ImportFixtures.csv(ImportFixtures.headerLine(),
                    row.replace("Hazard product", "\"" + "x".repeat(70_000) + "\""))));
            for (var response : refused) assertError(response, 400, "IMPORT_FILE_INVALID");
            assertThat(imports.counts()).isEqualTo(before);

            var readiness = api.send("GET", "/actuator/health/readiness", (CatalogTestApi.Actor) null, null);
            assertThat(readiness.statusCode()).isEqualTo(200);
            assertThat(json(readiness)).containsEntry("status", "UP");
            assertThat(report(imports.preview(admin, "normal.xlsx", CatalogImportTestApi.xlsx(rows))))
                    .containsEntry("created", 1);
        }
    }

    @Test
    void logsAndErrorBodiesOmitFileNamesAndCellValues(CapturedOutput output) throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            String category = "Privacy " + UUID.randomUUID();
            api.category(admin, category);
            String fileMarker = "PRIVATE_FILE_MARKER_01700000000.csv";
            String nameMarker = "PRIVATE_NAME_MARKER_01700000000";
            String descriptionMarker = "PRIVATE_DESCRIPTION_MARKER_01700000000";
            byte[] file = csv(List.of(with(createRow("EQUIPMENT", nameMarker, category), "description",
                    descriptionMarker)));
            var preview = imports.preview(admin, fileMarker, file);
            var applied = imports.apply(admin, UUID.randomUUID(), fileMarker, file);
            assertThat(report(preview)).containsEntry("created", 1);
            assertThat(report(applied)).containsEntry("applied", true);
            for (var response : List.of(preview, applied)) {
                assertThat(response.body()).doesNotContain(fileMarker, descriptionMarker, nameMarker);
            }

            var errors = List.of(
                    imports.preview(admin, fileMarker,
                            ImportFixtures.csv(ImportFixtures.headerLine() + "," + nameMarker)),
                    imports.preview(admin, fileMarker.replace(".csv", ".txt"), file),
                    imports.apply(admin, UUID.randomUUID(), fileMarker, file),
                    imports.preview(admin, fileMarker, tooMany(nameMarker, category)));
            assertError(errors.get(0), 400, "IMPORT_COLUMNS_INVALID");
            assertError(errors.get(1), 400, "IMPORT_FILE_INVALID");
            assertError(errors.get(2), 409, "IMPORT_ALREADY_APPLIED");
            assertError(errors.get(3), 400, "IMPORT_TOO_MANY_ROWS");
            for (var response : errors) {
                assertThat(response.body()).hasSizeLessThan(512).doesNotContain(fileMarker, nameMarker,
                        descriptionMarker, category);
            }
            var problem = report(imports.preview(admin, fileMarker,
                    csv(List.of(with(createRow("EQUIPMENT", nameMarker, category), "saleUnit", "=" + descriptionMarker)))));
            assertThat(problem.get("problems")).isEqualTo(List.of(problem(2, "saleUnit", "FORMULA", nameMarker)));
            // Positive control: the capture holds the application's request log, so an empty capture cannot pass.
            String requestId = applied.headers().firstValue("X-Request-ID").orElseThrow();
            assertThat(output.getAll()).contains(requestId);
            assertThat(output.getAll()).doesNotContain(fileMarker, nameMarker, descriptionMarker, admin.token(),
                    "PRIVATE_");
        }
    }

    /** One unquoted CSV line in template column order; the 15 cells give 14 commas. */
    private static String csvLine(Map<String, String> row) {
        return String.join(",", ImportFixtures.HEADER.stream().map(column -> row.getOrDefault(column, "")).toList());
    }

    private static byte[] tooMany(String name, String category) {
        var rows = new ArrayList<Map<String, String>>();
        for (int i = 0; i < 1_001; i++) rows.add(createRow("EQUIPMENT", name, category));
        return csv(rows);
    }

    private static Map<String, Object> nullValue(String field) {
        var changes = new java.util.HashMap<String, Object>();
        changes.put(field, null);
        return changes;
    }

    /** Applies one row and expects it to be refused on exactly this column and code, changing nothing. */
    private static void refused(CatalogImportTestApi imports, CatalogTestApi.Actor actor, Map<String, Object> product,
            Map<String, String> row, String column, String code) throws Exception {
        var api = imports.catalog;
        var before = imports.counts();
        var result = report(imports.apply(actor, UUID.randomUUID(), "r1.csv", csv(List.of(row))));
        assertThat(result).containsEntry("applied", false).containsEntry("problemRows", 1);
        assertThat(result.get("problems")).isEqualTo(List.of(problem(2, column, code, row.get("name"))));
        assertThat(imports.counts()).isEqualTo(before);
        if (product != null) assertThat(api.get(actor, product.get("id"))).isEqualTo(product);
    }
}
