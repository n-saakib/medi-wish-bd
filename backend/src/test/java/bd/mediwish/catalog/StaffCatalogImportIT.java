package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.UnaryOperator;

import static bd.mediwish.catalog.CatalogImportDerivedIT.xlsxFile;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.CatalogImportTestApi.xlsx;
import static bd.mediwish.catalog.CatalogVersionIT.changes;
import static bd.mediwish.catalog.CatalogVersionIT.grant;
import static bd.mediwish.catalog.CatalogVersionIT.revoke;
import static bd.mediwish.catalog.CatalogVersionIT.row;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Catalog import through real multipart HTTP and PostgreSQL (T5 I1, T6 R1, T7 V-3 and V-5): imports obey the
 * single-edit rules, ignore Moderator prices, refuse file hazards and log nothing private. The Ticket 22.01 derived
 * columns of an exported file are {@link CatalogImportDerivedIT}; callers and roles of the two routes are rows of
 * {@code RouteAccessIT}.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class StaffCatalogImportIT {
    private static final int ROWS = CatalogImportRules.MAX_ROWS;

    /** T5 I1, T6: the catalog version rises by one for each applied import that writes, and for nothing else (U1). */
    @Test
    void moderatorPreviewsAppliesAndReplaysCsvAndXlsxThenAdminPricesAndRestartKeepsTheReplay() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "Import IT " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, category).get("id"));
            var p1 = api.edit(admin, api.price(admin, api.medicine(admin, categoryId), "11.50", "12.00"),
                    Map.of("active", true));
            String p1Id = (String) p1.get("id");
            long version = version(api.application());

            // 1-2. Preview changes nothing.
            byte[] file = csv(List.of(createRow("MEDICINE", "Imported medicine A", category),
                    createRow("EQUIPMENT", "Imported equipment B", category),
                    updateRow(p1, Map.of("name", "P1 renamed by CSV", "sellingPrice", "9.00"))));
            var before = imports.counts();
            var preview = report(imports.preview(moderator, "catalog.csv", file));
            assertThat(preview).isEqualTo(expected(false, 3, 2, 1, 0, 1));
            assertThat(imports.counts()).isEqualTo(before);
            assertThat(version(api.application())).as("a preview").isEqualTo(version);

            // 3. Apply: Moderator's price cell ignored; new Products need a price; audit carries actor and request id.
            UUID i1 = UUID.randomUUID();
            var applied = imports.apply(moderator, i1, "catalog.csv", file);
            var appliedReport = report(applied);
            assertThat(appliedReport).isEqualTo(expected(true, 3, 2, 1, 0, 1));
            assertThat(version(api.application())).as("one bump for all rows of an import").isEqualTo(++version);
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
            assertThat(version(api.application())).as("a replay and the two refusals").isEqualTo(version);

            // 6. The same rows as XLSX give the same outcome.
            p1 = api.get(admin, p1Id);
            byte[] workbook = xlsx(List.of(createRow("MEDICINE", "Imported medicine C", category),
                    createRow("EQUIPMENT", "Imported equipment D", category),
                    updateRow(p1, Map.of("name", "P1 renamed by XLSX", "sellingPrice", "9.00"))));
            assertThat(report(imports.preview(moderator, "catalog.XLSX", workbook))).isEqualTo(preview);
            assertThat(version(api.application())).as("an XLSX preview").isEqualTo(version);
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "catalog.XLSX", workbook)))
                    .isEqualTo(appliedReport);
            assertThat(version(api.application())).as("the XLSX apply").isEqualTo(++version);
            assertThat(api.get(admin, p1Id)).containsEntry("name", "P1 renamed by XLSX")
                    .containsEntry("sellingPrice", "11.50");
            var afterXlsx = imports.counts();
            assertThat(afterXlsx).isEqualTo(List.of(afterApply.get(0) + 2, afterApply.get(1) + 3,
                    afterApply.get(2) + 1));

            // 6b. A file that only updates may be imported twice; the second time it changes nothing.
            UUID equipmentB = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Imported equipment B");
            p1 = api.get(admin, p1Id);
            byte[] updates = csv(List.of(updateRow(p1, Map.of("brandName", "Brand A")),
                    updateRow(api.get(admin, equipmentB), Map.of("description", "Line one\nLine two"))));
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "update.csv", updates)))
                    .isEqualTo(expected(true, 2, 0, 2, 0, 0));
            assertThat(version(api.application())).as("an update-only file").isEqualTo(++version);
            var afterUpdate = imports.counts();
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "update.csv", updates)))
                    .isEqualTo(expected(true, 2, 0, 0, 2, 0));
            assertThat(version(api.application())).as("an unchanged file").isEqualTo(version);
            var afterAgain = imports.counts();
            assertThat(afterAgain).isEqualTo(List.of(afterUpdate.get(0), afterUpdate.get(1), afterUpdate.get(2) + 1));
            assertThat(api.get(admin, p1Id)).containsEntry("brandName", "Brand A")
                    .containsEntry("version", ((Number) p1.get("version")).intValue() + 1);
            assertThat(api.get(admin, equipmentB)).containsEntry("description", "Line one\nLine two");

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
            assertThat(imports.counts()).isEqualTo(afterAgain);
            assertThat(version(api.application())).as("a file with problems").isEqualTo(version);

            // 8. An Admin XLSX prices and activates a new Product.
            byte[] priced = xlsx(List.of(with(with(with(createRow("EQUIPMENT", "Admin priced import", category),
                    "sellingPrice", "25.00"), "mrp", "30.00"), "active", "true")));
            UUID pricedImport = UUID.randomUUID();
            var pricedResponse = imports.apply(admin, pricedImport, "priced.xlsx", priced);
            assertThat(report(pricedResponse)).isEqualTo(expected(true, 1, 1, 0, 0, 0));
            assertThat(version(api.application())).as("the Admin's apply").isEqualTo(++version);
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
            assertThat(version(api.application())).as("a replay after restart").isEqualTo(version);
        }
    }

    /** T6 R1. */
    @Test
    @Tag("regression")
    void importRowsAreRefusedExactlyWhereTheEquivalentSingleEditIsRefused() throws Exception {
        try (var imports = start()) {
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
            // A row that carries an older version than the stored one.
            var stale = with(updateRow(medicine, Map.of("name", "R1 stale row")), "version", "0");
            var previewed = report(imports.preview(moderator, "stale.csv", csv(List.of(stale))));
            assertThat(previewed.get("problems"))
                    .isEqualTo(List.of(problem(2, "version", "STALE", "R1 stale row")));
        }
    }

    /** T6 R1. */
    @Test
    @Tag("regression")
    void moderatorHiddenAndFormulaPriceCellsNeverChangePrices() throws Exception {
        try (var imports = start()) {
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

            Map<String, Object> formulaRow = new LinkedHashMap<>(updateRow(product,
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

            // The role that applies decides, not the role that previewed.
            var demoted = api.actor("ADMIN");
            var own = api.price(admin, api.equipment(admin, categoryId), "10.00", null);
            byte[] priced = csv(List.of(updateRow(own, Map.of("sellingPrice", "8.00"))));
            assertThat(report(imports.preview(demoted, "price.csv", priced))).as("an Admin's preview")
                    .containsEntry("updated", 1).containsEntry("priceCellsIgnored", 0);
            api.replaceRole(demoted, "MODERATOR");
            assertThat(report(imports.apply(demoted, UUID.randomUUID(), "price.csv", priced)))
                    .as("the apply after the demotion").containsEntry("applied", true).containsEntry("updated", 0)
                    .containsEntry("unchanged", 1).containsEntry("priceCellsIgnored", 1);
            assertThat(api.get(admin, own.get("id"))).containsEntry("sellingPrice", "10.00");
        }
    }

    /**
     * T6 R1, T7 V-3: every refused file, by preview and, for the hazards and the size limit, by apply. Each error body
     * stays under 512 bytes, nothing is stored and the service stays ready. The accepted side of the size limit is a
     * 3 MiB file of 1,000 long rows.
     */
    @Test
    @Tag("regression")
    void everyInvalidOrHazardousFileIsRefusedAndTheServiceStaysReady() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            String category = "Hazard " + UUID.randomUUID();
            api.category(admin, category);
            var rows = List.of(createRow("EQUIPMENT", "Hazard product", category));
            byte[] valid = csv(rows);
            byte[] ole2 = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1};
            // CSV structure (V-3): an unclosed quote in the last field of the last row, 14 and 16 fields, and a
            // 70,000-character field.
            String line = csvLine(rows.getFirst());
            var many = new ArrayList<Map<String, String>>();
            for (int i = 0; i < 1_001; i++) many.add(createRow("EQUIPMENT", "Row " + i, category));
            byte[] oversize = new byte[3 * 1024 * 1024 + 512 * 1024];
            java.util.Arrays.fill(oversize, (byte) 'a');
            byte[] unknownDerived = ImportFixtures.csv(ImportFixtures.headerLine() + ",derived.effectivePriceX",
                    line + ",x");

            var refused = new ArrayList<RefusedFile>();
            var hazards = XlsxSheetReaderTest.hazards().toList();
            for (int i = 0; i < hazards.size(); i++) {
                UnaryOperator<ImportFixtures.Workbook> hazard = hazards.get(i);
                refused.add(new RefusedFile("hazard " + i, "hazard.xlsx",
                        hazard.apply(CatalogImportTestApi.workbook(rows)).bytes(), "IMPORT_FILE_INVALID", true));
            }
            refused.addAll(List.of(
                    file("legacy.xlsx", ole2, "IMPORT_FILE_INVALID"),
                    file("legacy.xls", ole2, "IMPORT_FILE_INVALID"),
                    file("zip.csv", CatalogImportTestApi.xlsx(rows), "IMPORT_FILE_INVALID"),
                    file("macro.xlsm", CatalogImportTestApi.xlsx(rows), "IMPORT_FILE_INVALID"),
                    file("latin1.csv", new byte[] {'i', 'd', (byte) 0xE9, '\r', '\n'}, "IMPORT_FILE_INVALID"),
                    file("empty.csv", new byte[0], "IMPORT_FILE_INVALID"),
                    file("unclosed.csv", ImportFixtures.csv(ImportFixtures.headerLine(), line + "\"1.00"),
                            "IMPORT_FILE_INVALID"),
                    file("fourteen.csv", ImportFixtures.csv(ImportFixtures.headerLine(),
                            line.substring(0, line.lastIndexOf(','))), "IMPORT_FILE_INVALID"),
                    file("sixteen.csv", ImportFixtures.csv(ImportFixtures.headerLine(), line + ","),
                            "IMPORT_FILE_INVALID"),
                    file("long.csv", ImportFixtures.csv(ImportFixtures.headerLine(),
                            line.replace("Hazard product", "\"" + "x".repeat(70_000) + "\"")), "IMPORT_FILE_INVALID"),
                    file("valid.txt", valid, "IMPORT_FILE_INVALID"),
                    file("valid.xlsx", valid, "IMPORT_FILE_INVALID"),
                    file("columns.csv", ImportFixtures.csv(ImportFixtures.headerLine() + ",effectivePrice"),
                            "IMPORT_COLUMNS_INVALID"),
                    new RefusedFile("unknown derived column in CSV", "derived.csv", unknownDerived,
                            "IMPORT_COLUMNS_INVALID", true),
                    new RefusedFile("unknown derived column in XLSX", "derived.xlsx",
                            xlsxFile(parse("csv", unknownDerived), false), "IMPORT_COLUMNS_INVALID", false),
                    new RefusedFile("an empty file name", "", valid, "INVALID_REQUEST", false),
                    file("many.csv", csv(many), "IMPORT_TOO_MANY_ROWS"),
                    new RefusedFile("3.5 MiB", "large.csv", oversize, "INVALID_REQUEST", true)));

            var before = imports.counts();
            var softly = new SoftAssertions();
            for (var bad : refused) {
                softly.assertThatCode(() -> assertRefused(imports.preview(admin, bad.fileName(), bad.bytes()),
                        bad.code())).as("preview %s", bad.row()).doesNotThrowAnyException();
                if (bad.alsoApplied()) {
                    softly.assertThatCode(() -> assertRefused(
                                    imports.apply(admin, UUID.randomUUID(), bad.fileName(), bad.bytes()), bad.code()))
                            .as("apply %s", bad.row()).doesNotThrowAnyException();
                }
            }
            softly.assertAll();
            assertThat(imports.counts()).isEqualTo(before);

            // The accepted side of the size limit: each filled description adds its quotes; spread the rest of the
            // 3 MiB over the rows.
            var longRows = new ArrayList<Map<String, String>>();
            for (int i = 0; i < ROWS; i++) longRows.add(createRow("EQUIPMENT", "Large row " + i, category));
            int limit = 3 * 1024 * 1024;
            int perRow = (limit - csv(longRows).length - 4 * 1024) / ROWS - 2;
            assertThat(perRow).isBetween(2_000, 4_000);
            for (var row : longRows) row.put("description", "d".repeat(perRow));
            byte[] large = csv(longRows);
            assertThat(large.length).isGreaterThan(limit - 8 * 1024).isLessThanOrEqualTo(limit);
            assertThat(report(imports.preview(admin, "large.csv", large))).containsEntry("rows", ROWS)
                    .containsEntry("created", ROWS).containsEntry("problemRows", 0)
                    .containsEntry("problems", List.of());

            var readiness = api.send("GET", "/actuator/health/readiness", (CatalogTestApi.Actor) null, null);
            assertThat(readiness.statusCode()).isEqualTo(200);
            assertThat(json(readiness)).containsEntry("status", "UP");
            assertThat(report(imports.preview(admin, "normal.xlsx", CatalogImportTestApi.xlsx(rows))))
                    .containsEntry("created", 1);
            assertThat(imports.counts()).isEqualTo(before);
        }
    }

    /** T6 R1. */
    @Test
    @Tag("regression")
    void logsAndErrorBodiesOmitFileNamesAndCellValues(CapturedOutput output) throws Exception {
        try (var imports = start()) {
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

            var tooMany = new ArrayList<Map<String, String>>();
            for (int i = 0; i < 1_001; i++) tooMany.add(createRow("EQUIPMENT", nameMarker, category));
            var errors = List.of(
                    imports.preview(admin, fileMarker,
                            ImportFixtures.csv(ImportFixtures.headerLine() + "," + nameMarker)),
                    imports.preview(admin, fileMarker.replace(".csv", ".txt"), file),
                    imports.apply(admin, UUID.randomUUID(), fileMarker, file),
                    imports.preview(admin, fileMarker, csv(tooMany)));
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

    /**
     * V-5 with Ticket 22.01 Q-4 and E8: on priced data with a Discount, so that the one pricing query for
     * {@code derivedCellsIgnored} really runs, a 1,000-row preview stays at 11 statements and the apply at 7 a row.
     */
    @Test
    void oneThousandUpdateRowsPreviewAndApplyInBoundedStatements() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String category = "Measured import " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(moderator, category).get("id"));
            api.database().update("""
                    INSERT INTO products (id, kind, name, sale_unit, category_id, selling_price, active,
                        require_validation, version, created_at, updated_at)
                    SELECT gen_random_uuid(), 'EQUIPMENT', 'Measured import ' || n, '1 piece', ?, 10.00,
                        false, false, 0, now(), now() FROM generate_series(1, ?) n
                    """, categoryId, ROWS);
            CatalogExportIT.discount(api, admin, "CATEGORY", categoryId, "PERCENTAGE", "10", DiscountTestApi.TODAY);
            var ids = api.database().query("SELECT id FROM products WHERE category_id = ? ORDER BY name",
                    row -> row.getObject(1, UUID.class), categoryId);
            assertThat(ids).hasSize(ROWS);
            var rows = new ArrayList<Map<String, String>>();
            for (int i = 0; i < ids.size(); i++) {
                var row = new LinkedHashMap<String, String>();
                row.put("id", ids.get(i).toString());
                row.put("version", "0");
                row.put("kind", "EQUIPMENT");
                row.put("name", "Measured renamed " + i);
                row.put("category", category);
                row.put("saleUnit", "1 piece");
                row.put("requireValidation", "false");
                row.put("active", "false");
                row.put("sellingPrice", "10.00");
                rows.add(row);
            }
            byte[] file = csv(rows);
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);

            statistics.clear();
            var preview = report(imports.preview(moderator, "measured.csv", file));
            long previewStatements = statistics.getPrepareStatementCount();
            assertThat(preview).containsEntry("updated", ROWS).containsEntry("problemRows", 0)
                    .containsEntry("priceCellsIgnored", 0).containsEntry("derivedCellsIgnored", 0);
            // Ticket 21's bound of 10, plus at most E8's one candidate-Discount query.
            assertThat(previewStatements).isPositive().isLessThanOrEqualTo(11L);

            statistics.clear();
            var applied = report(imports.apply(moderator, UUID.randomUUID(), "measured.csv", file));
            long applyStatements = statistics.getPrepareStatementCount();
            assertThat(applied).containsEntry("applied", true).containsEntry("updated", ROWS);
            assertThat(api.database().single("SELECT count(*) FROM products WHERE category_id = ? AND version = 1 "
                    + "AND name LIKE 'Measured renamed %'", Long.class, categoryId)).isEqualTo(ROWS);
            assertThat(applyStatements).isLessThanOrEqualTo(7L * ROWS);
        }
    }

    /** U6: the import is not remembered as done, so the same id and bytes apply once the bump works again. */
    @Test
    @Tag("recovery")
    void aFailedBumpRollsAOneRowCatalogImportBackAndTheSameRetryApplies() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            UUID categoryId = id(api.category(admin, "Failed import bump " + token()));
            UUID productId = id(api.medicine(admin, categoryId));
            var product = api.get(admin, productId);
            String name = "Imported after failed bump " + token();
            byte[] file = csv(List.of(updateRow(product, Map.of("name", name))));
            UUID importId = UUID.randomUUID();
            long before = version(api.application());
            String row = row(api.database(), productId);
            long changes = changes(api.database(), productId);

            revoke(api.database());
            try {
                assertError(imports.apply(admin, importId, "catalog.csv", file), 500, "INTERNAL_ERROR");
                assertThat(row(api.database(), productId)).as("the Product row is unchanged").isEqualTo(row);
                assertThat(changes(api.database(), productId)).as("no change record commits").isEqualTo(changes);
                assertThat(api.database().single("SELECT count(*) FROM catalog_imports WHERE id = ?", Long.class,
                        importId)).as("no import record commits").isZero();
                assertThat(version(api.application())).isEqualTo(before);
            } finally {
                grant(api.database());
            }

            assertThat(report(imports.apply(admin, importId, "catalog.csv", file))).containsEntry("applied", true)
                    .containsEntry("updated", 1);
            assertThat(api.get(admin, productId)).containsEntry("name", name);
            assertThat(changes(api.database(), productId)).isEqualTo(changes + 1);
            assertThat(version(api.application())).isEqualTo(before + 1);
        }
    }

    /** T5 I1: an imported Product is public at once, and a move into a discounted Category changes its price. */
    @Test
    void anImportedProductIsPublicAtOnceAndACategoryMoveChangesItsDiscount() throws Exception {
        try (var imports = start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            String fromName = "Public import " + UUID.randomUUID();
            UUID from = UUID.fromString((String) api.category(admin, fromName).get("id"));
            String toName = "Discount to " + UUID.randomUUID();
            UUID to = UUID.fromString((String) api.category(admin, toName).get("id"));
            CatalogExportIT.discount(api, admin, "CATEGORY", to, "PERCENTAGE", "10", DiscountTestApi.TODAY);
            byte[] file = csv(List.of(
                    with(with(createRow("MEDICINE", "Public imported medicine", fromName), "sellingPrice", "100.00"),
                            "active", "true"),
                    createRow("EQUIPMENT", "Unpriced imported equipment", fromName)));
            assertThat(report(imports.apply(admin, UUID.randomUUID(), "public.csv", file)))
                    .isEqualTo(expected(true, 2, 2, 0, 0, 0));
            UUID active = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Public imported medicine");
            UUID unpriced = api.database().single("SELECT id FROM products WHERE name = ?", UUID.class,
                    "Unpriced imported equipment");
            var publicView = api.send("GET", "/api/products/" + active, (CatalogTestApi.Actor) null, null);
            assertThat(publicView.statusCode()).isEqualTo(200);
            assertThat(json(publicView)).containsEntry("name", "Public imported medicine");
            var listed = api.send("GET", "/api/categories/" + from + "/products", (CatalogTestApi.Actor) null, null);
            assertThat(listed.statusCode()).isEqualTo(200);
            assertThat(listed.body()).contains(active.toString()).doesNotContain(unpriced.toString());
            assertError(api.send("GET", "/api/products/" + unpriced, (CatalogTestApi.Actor) null, null), 404,
                    "NOT_FOUND");
            assertError(api.send("GET", "/api/products/" + unpriced + "/price", (CatalogTestApi.Actor) null, null),
                    404, "NOT_FOUND");

            String pricePath = "/api/products/" + active + "/price";
            assertThat(json(api.send("GET", pricePath, (CatalogTestApi.Actor) null, null)))
                    .containsEntry("price", "100.00");
            long discounts = api.database().single("SELECT count(*) FROM discounts", Long.class);
            long discountChanges = api.database().single("SELECT count(*) FROM discount_changes", Long.class);

            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "move.csv",
                    csv(List.of(updateRow(api.get(admin, active), Map.of("category", toName.toUpperCase())))))))
                    .isEqualTo(expected(true, 1, 0, 1, 0, 0));
            var price = json(api.send("GET", pricePath, (CatalogTestApi.Actor) null, null));
            assertThat(price).containsEntry("sellingPrice", "100.00").containsEntry("price", "90.00")
                    .containsEntry("discount", Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "10"));
            assertThat(api.get(admin, active)).containsEntry("categoryId", to.toString())
                    .containsEntry("sellingPrice", "100.00").containsEntry("effectivePrice", "90.00");
            assertThat(api.database().single("SELECT count(*) FROM discounts", Long.class)).isEqualTo(discounts);
            assertThat(api.database().single("SELECT count(*) FROM discount_changes", Long.class))
                    .isEqualTo(discountChanges);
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

    private record RefusedFile(String row, String fileName, byte[] bytes, String code, boolean alsoApplied) {}

    /** A refused file that only the preview needs to see. */
    private static RefusedFile file(String fileName, byte[] bytes, String code) {
        return new RefusedFile(fileName, fileName, bytes, code, false);
    }

    private static void assertRefused(HttpResponse<String> response, String code) {
        assertError(response, 400, code);
        assertThat(response.body()).hasSizeLessThan(512);
    }

    private static Map<String, String> with(Map<String, String> row, String column, String value) {
        var copy = new LinkedHashMap<>(row);
        copy.put(column, value);
        return copy;
    }

    @SuppressWarnings("unchecked")
    private static List<String> changeTypes(Map<String, Object> product) {
        return ((List<Map<String, Object>>) product.get("history")).stream()
                .map(row -> (String) row.get("changeType")).toList();
    }

    /** One unquoted CSV line in template column order; the 15 cells give 14 commas. */
    private static String csvLine(Map<String, String> row) {
        return String.join(",", ImportFixtures.HEADER.stream().map(column -> row.getOrDefault(column, "")).toList());
    }

    private static Map<String, Object> nullValue(String field) {
        var changes = new HashMap<String, Object>();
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
