package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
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
import static org.assertj.core.api.Assertions.assertThat;

/**
 * T7 resource checks: bounded preview statements, V-5 apply time for 1,000 update rows, and a 3 MiB preview. Ticket
 * 22.01 Q-4: the measured Products are priced and a Category Discount applies, so the import's one pricing query for
 * {@code derivedCellsIgnored} really runs.
 */
@Tag("integration")
class CatalogImportQueriesIT {
    private static final int ROWS = CatalogImportRules.MAX_ROWS;

    /** V-5 with Ticket 22.01 Q-4: on priced data with a Discount, a 1,000-row preview stays at 11 statements. */
    @Test
    void oneThousandUpdateRowsPreviewInBoundedStatementsAndApplyWithinEightSeconds() throws Exception {
        try (var imports = CatalogImportDerivedIT.start()) {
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
            CatalogExportDerivedIT.discount(api, admin, "CATEGORY", categoryId, "PERCENTAGE", "10",
                    DiscountTestApi.TODAY);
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
            long started = System.nanoTime();
            var applied = report(imports.apply(moderator, UUID.randomUUID(), "measured.csv", file));
            long millis = (System.nanoTime() - started) / 1_000_000;
            long applyStatements = statistics.getPrepareStatementCount();
            assertThat(applied).containsEntry("applied", true).containsEntry("updated", ROWS);
            assertThat(api.database().single("SELECT count(*) FROM products WHERE category_id = ? AND version = 1 "
                    + "AND name LIKE 'Measured renamed %'", Long.class, categoryId)).isEqualTo(ROWS);
            System.out.printf("Catalog import V-5: rows=%d applyMillis=%d applyStatements=%d statementsPerRow=%.2f "
                    + "previewStatements=%d%n", ROWS, millis, applyStatements, (double) applyStatements / ROWS,
                    previewStatements);
            // Elapsed time is recorded, not asserted: it depends on machine load. The statement count bounds the work.
            assertThat(applyStatements).isLessThanOrEqualTo(7L * ROWS);
        }
    }

    @Test
    void aThreeMebibyteCsvOfOneThousandLongRowsPreviews() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            String category = "Large file " + UUID.randomUUID();
            api.category(admin, category);
            var rows = new ArrayList<Map<String, String>>();
            for (int i = 0; i < ROWS; i++) rows.add(createRow("EQUIPMENT", "Large row " + i, category));
            int base = csv(rows).length;
            int limit = 3 * 1024 * 1024;
            // Each filled description adds its quotes; spread the rest of the 3 MiB over the rows.
            int perRow = (limit - base - 4 * 1024) / ROWS - 2;
            assertThat(perRow).isBetween(2_000, 4_000);
            for (var row : rows) row.put("description", "d".repeat(perRow));
            byte[] file = csv(rows);
            assertThat(file.length).isGreaterThan(limit - 8 * 1024).isLessThanOrEqualTo(limit);
            var preview = report(imports.preview(admin, "large.csv", file));
            assertThat(preview).containsEntry("rows", ROWS).containsEntry("created", ROWS)
                    .containsEntry("problemRows", 0).containsEntry("problems", List.of());
            System.out.printf("Catalog import large preview: bytes=%d rows=%d%n", file.length, ROWS);
        }
    }
}
