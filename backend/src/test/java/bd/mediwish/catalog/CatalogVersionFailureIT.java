package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestDatabase;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T5/T6 (U6): a failed version bump rolls the whole staff command back with the existing 500 envelope, so no
 * catalog change commits without its version; the same retry succeeds once the bump works again. The failure is a
 * real PostgreSQL permission error on the run role, which owns the table. Covered for a Product edit, an image upload
 * (whose stored object is compensated) and a one-row catalog import.
 */
@Tag("integration")
@Tag("recovery")
class CatalogVersionFailureIT {
    @Test
    void aFailedBumpRollsTheEditBackAndTheSameRetrySucceedsOnceTheBumpWorks() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            UUID productId = id(product);
            String path = "/api/staff/products/" + productId;
            var edit = CatalogTestApi.catalogBody(product, Map.of("name", "Failed bump " + token()));
            long before = version(api);
            String row = row(api.database(), productId);
            long changes = changes(api.database(), productId);

            revoke(api.database());
            try {
                assertError(api.send("PUT", path, admin, edit), 500, "INTERNAL_ERROR");
                assertThat(row(api.database(), productId)).as("the Product row is unchanged").isEqualTo(row);
                assertThat(changes(api.database(), productId)).as("no change record commits").isEqualTo(changes);
                assertThat(version(api)).isEqualTo(before);
            } finally {
                grant(api.database());
            }

            var retried = api.send("PUT", path, admin, edit);
            assertThat(retried.statusCode()).isEqualTo(200);
            assertThat(api.get(admin, productId)).containsEntry("name", edit.get("name"))
                    .containsEntry("version", ((Number) product.get("version")).intValue() + 1);
            assertThat(changes(api.database(), productId)).isEqualTo(changes + 1);
            assertThat(version(api)).isEqualTo(before + 1);
        }
    }

    @Test
    void aFailedBumpRollsAnImageUploadBackAndRemovesTheStoredObject() throws Exception {
        try (var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            var admin = api.actor("ADMIN");
            UUID categoryId = id(api.category(admin, "Failed image bump " + token()));
            UUID productId = id(api.medicine(admin, categoryId));
            UUID imageId = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(64, 64);
            long before = version(api.application());
            long files = images.files();

            revoke(api.database());
            try {
                assertError(images.upload(admin, productId, imageId, png, "image/png", "synthetic.png", Map.of()),
                        500, "INTERNAL_ERROR");
                assertThat(imageRows(api.database(), productId)).as("no image row commits").isZero();
                assertThat(images.object(productId, imageId, "png")).as("the stored object is compensated")
                        .satisfies(path -> assertThat(Files.exists(path)).isFalse());
                assertThat(images.files()).as("no object is left in storage").isEqualTo(files);
                assertThat(version(api.application())).isEqualTo(before);
            } finally {
                grant(api.database());
            }

            var retried = images.upload(admin, productId, imageId, png, "image/png", "synthetic.png", Map.of());
            assertThat(retried.statusCode()).isEqualTo(201);
            assertThat(imageRows(api.database(), productId)).isOne();
            assertThat(Files.exists(images.object(productId, imageId, "png"))).isTrue();
            assertThat(version(api.application())).isEqualTo(before + 1);
        }
    }

    @Test
    void aFailedBumpRollsAOneRowCatalogImportBackAndTheSameRetryApplies() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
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

    private static void revoke(TestDatabase database) throws Exception {
        assertThat(database.update("REVOKE UPDATE ON catalog_version FROM CURRENT_USER")).isZero();
    }

    private static void grant(TestDatabase database) throws Exception {
        database.update("GRANT UPDATE ON catalog_version TO CURRENT_USER");
    }

    private static String row(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class, productId);
    }

    private static long changes(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT count(*) FROM product_changes WHERE product_id = ?", Long.class, productId);
    }

    private static long imageRows(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT count(*) FROM product_images WHERE product_id = ?", Long.class, productId);
    }
}
