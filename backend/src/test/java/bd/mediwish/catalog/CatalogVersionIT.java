package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static bd.mediwish.catalog.PublicCatalogIT.read;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T5 (I1 backend half) and T7: every writing catalog command raises the committed catalog version by exactly
 * one through the real staff API; no-ops, replays and rejected commands leave it alone; the version is never held in
 * memory; the version route and the four cached reads keep their contracts; and a failed bump commits nothing (U6). The
 * import's bump is in {@code StaffCatalogImportIT}.
 */
@Tag("integration")
class CatalogVersionIT {
    static final String VERSION = "/api/catalog/version";

    @Test
    void everyWritingCommandBumpsOnceAndNoOpsReplaysAndRejectionsDoNot() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var customer = api.actor("CUSTOMER");
            var softly = new SoftAssertions();
            productAndCategoryCommands(softly, api, admin, customer);
            discountCommands(softly, api, admin);
            imageCommands(softly, api, admin);
            softly.assertAll();
        }
    }

    @Test
    void theVersionIsReadFromTheTableOnEveryRequestAndSurvivesARestart() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            assertThat(versionView(api).get("version")).isEqualTo("1");
            var product = listed(api, admin, "EQUIPMENT", id(category), Map.of(), "80.00");
            var paths = publicReads(category, product.get("id"), "/api/products/" + product.get("id") + "/price");
            var current = versionView(api);
            var bodies = new LinkedHashMap<String, String>();
            for (String path : paths) bodies.put(path, read(api, path).body());

            api.restart(TODAY);
            assertThat(versionView(api)).isEqualTo(current);
            for (String path : paths) assertThat(read(api, path).body()).as(path).isEqualTo(bodies.get(path));

            assertThat(api.database().update("UPDATE catalog_version SET version = 4242 WHERE id = 1")).isOne();
            assertThat(versionView(api)).containsEntry("version", "4242")
                    .containsEntry("generation", current.get("generation"));
            api.category(admin);
            assertThat(versionView(api)).containsEntry("version", "4243");
        }
    }

    /** Also T7 (Q23): the version read is one statement, and a {@code cv} key adds no query to any cached read. */
    @Test
    void theVersionRouteAndTheFourCachedReadsKeepTheirContracts() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Contract " + token());
            var product = listed(api, admin, "EQUIPMENT", id(category), Map.of(), "80.00");
            image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), "Front");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "25", TODAY, null);

            var response = read(api, VERSION);
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
            assertThat(response.headers().allValues("X-Request-ID")).singleElement().asString()
                    .matches(TestApplication.UUID_PATTERN);
            var view = json(response);
            assertThat(view).containsOnlyKeys("generation", "version", "businessDate")
                    .containsEntry("businessDate", TODAY.toString());
            assertThat((String) view.get("generation")).matches(TestApplication.UUID_PATTERN);
            assertThat((String) view.get("version")).matches("[0-9]+");
            String cv = view.get("generation") + "." + view.get("version") + "." + view.get("businessDate");

            var statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                    .getStatistics();
            statistics.setStatisticsEnabled(true);
            assertThat(statements(api, statistics, VERSION)).as("the version read is one statement").isOne();

            for (String path : publicReads(category, product.get("id"), "/api/discounted-products")) {
                var plain = read(api, path);
                String keyedPath = path + (path.contains("?") ? "&" : "?") + "cv=" + cv;
                var keyed = read(api, keyedPath);
                assertThat(plain.statusCode()).as(path).isEqualTo(200);
                assertThat(keyed.statusCode()).as(path).isEqualTo(200);
                assertThat(keyed.body()).as(path).isEqualTo(plain.body());
                assertThat(keyed.headers().allValues("Cache-Control")).as(path)
                        .isEqualTo(plain.headers().allValues("Cache-Control")).containsExactly("no-store");
                long plainStatements = statements(api, statistics, path);
                assertThat(plainStatements).as(path).isPositive();
                assertThat(statements(api, statistics, keyedPath)).as("cv adds no query to %s", path)
                        .isEqualTo(plainStatements);
            }
        }
    }

    /** U6: the run role's {@code UPDATE} on the version is revoked, a real PostgreSQL permission error. */
    @Test
    @Tag("recovery")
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

    // ---- Helpers shared with other suites ----

    /** The committed version as {@code GET /api/catalog/version} returns it. */
    static long version(TestApplication application) throws Exception {
        var response = application.send("GET", VERSION, Map.of(), null);
        assertThat(response.statusCode()).isEqualTo(200);
        return Long.parseLong((String) json(response).get("version"));
    }

    static long version(DiscountTestApi api) throws Exception { return version(api.application()); }

    static Map<String, Object> versionView(DiscountTestApi api) throws Exception {
        return successful(read(api, VERSION), 200);
    }

    interface Command { void run() throws Exception; }

    /**
     * Runs one named command and records softly whether it passed its own assertions and the version moved by exactly
     * {@code expected}, so that one failed command does not stop the later groups.
     */
    static void bumps(SoftAssertions softly, DiscountTestApi api, String name, long expected, Command command)
            throws Exception {
        long before = version(api);
        try {
            command.run();
        } catch (AssertionError failed) {
            softly.fail("command failed: " + name, failed);
        }
        softly.assertThat(version(api) - before).as("catalog version change: %s", name).isEqualTo(expected);
    }

    /** Makes every version bump fail with a real PostgreSQL permission error: the run role owns the table. */
    static void revoke(TestDatabase database) throws Exception {
        assertThat(database.update("REVOKE UPDATE ON catalog_version FROM CURRENT_USER")).isZero();
    }

    static void grant(TestDatabase database) throws Exception {
        database.update("GRANT UPDATE ON catalog_version TO CURRENT_USER");
    }

    /** The stored Product row as JSON. */
    static String row(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class, productId);
    }

    static long changes(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT count(*) FROM product_changes WHERE product_id = ?", Long.class, productId);
    }

    /** One multipart image upload with optional {@code altText} and {@code replaces} fields. */
    static HttpResponse<String> upload(TestApplication application, CatalogTestApi.Actor actor, Map<String, Object> product,
            UUID imageId, byte[] png, Map<String, String> fields) throws Exception {
        String boundary = "catalog-version-" + UUID.randomUUID();
        var body = new ByteArrayOutputStream();
        part(body, boundary, "id", imageId.toString());
        for (var field : fields.entrySet()) part(body, boundary, field.getKey(), field.getValue());
        body.writeBytes(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"fixture.png\""
                + "\r\nContent-Type: image/png\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        body.writeBytes(png);
        body.writeBytes(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(application.uri("/api/staff/products/" + product.get("id")
                            + "/images"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .header("Authorization", "Bearer " + actor.token())
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())).build();
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }

    private static void part(ByteArrayOutputStream out, String boundary, String name, String value) {
        out.writeBytes(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value
                + "\r\n").getBytes(StandardCharsets.UTF_8));
    }

    private static void productAndCategoryCommands(SoftAssertions softly, DiscountTestApi api,
            CatalogTestApi.Actor admin, CatalogTestApi.Actor customer) throws Exception {
        var created = new LinkedHashMap<String, Object>();
        bumps(softly, api, "category create", 1, () -> created.putAll(category(api, admin, "Version " + token())));
        bumps(softly, api, "category create replay", 0, () -> successful(api.send("POST", "/api/staff/categories",
                admin, Map.of("id", created.get("id"), "name", created.get("name"))), 200));
        var category = new LinkedHashMap<>(created);
        String categoryPath = "/api/staff/categories/" + category.get("id");
        bumps(softly, api, "category rename", 1, () -> category.putAll(successful(api.send("PUT", categoryPath, admin,
                Map.of("name", "Renamed " + token(), "active", true, "version", category.get("version"))), 200)));
        bumps(softly, api, "identical category update", 0, () -> successful(api.send("PUT", categoryPath, admin,
                Map.of("name", category.get("name"), "active", true, "version", category.get("version"))), 200));
        bumps(softly, api, "stale category update", 0, () -> assertError(api.send("PUT", categoryPath, admin,
                Map.of("name", "Stale " + token(), "active", true, "version", 0)), 409, "STALE_UPDATE"));
        var other = category(api, admin, "Version other " + token());

        var draft = CatalogTestApi.draft("EQUIPMENT", id(category));
        var product = new LinkedHashMap<String, Object>();
        bumps(softly, api, "Product create", 1, () -> product.putAll(successful(api.send("POST",
                "/api/staff/products", admin, draft), 201)));
        bumps(softly, api, "Product create replay", 0, () -> successful(api.send("POST", "/api/staff/products", admin,
                draft), 200));
        bumps(softly, api, "pricing", 1, () -> product.putAll(api.price(admin, product, "120.00")));
        bumps(softly, api, "identical pricing", 0, () -> product.putAll(api.price(admin, product, "120.00")));
        bumps(softly, api, "catalog edit", 1,
                () -> product.putAll(api.edit(admin, product, Map.of("name", "Edited " + token()))));
        bumps(softly, api, "identical catalog edit", 0, () -> product.putAll(api.edit(admin, product, Map.of())));
        bumps(softly, api, "activation", 1, () -> product.putAll(api.edit(admin, product, Map.of("active", true))));
        bumps(softly, api, "Category move", 1,
                () -> product.putAll(api.edit(admin, product, Map.of("categoryId", other.get("id")))));
        bumps(softly, api, "deactivation", 1,
                () -> product.putAll(api.edit(admin, product, Map.of("active", false))));

        String path = "/api/staff/products/" + product.get("id");
        bumps(softly, api, "stale Product edit", 0, () -> assertError(api.send("PUT", path, admin,
                CatalogTestApi.catalogBody(product, Map.of("name", "Stale " + token(), "version", 0))),
                409, "STALE_UPDATE"));
        bumps(softly, api, "invalid Product edit", 0, () -> assertError(api.send("PUT", path, admin,
                CatalogTestApi.catalogBody(product, Map.of("name", ""))), 400, "INVALID_REQUEST"));
        bumps(softly, api, "Customer Product edit", 0, () -> assertThat(api.send("PUT", path, customer,
                CatalogTestApi.catalogBody(product, Map.of("name", "Denied " + token()))).statusCode())
                .isEqualTo(403));
        bumps(softly, api, "anonymous Product edit", 0, () -> assertThat(api.send("PUT", path,
                (CatalogTestApi.Actor) null, CatalogTestApi.catalogBody(product, Map.of("name", "Anonymous " + token())))
                .statusCode()).isEqualTo(401));
    }

    private static void discountCommands(SoftAssertions softly, DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
        var body = DiscountTestApi.createBody(UUID.randomUUID(), "PRODUCT", id(product), "PERCENTAGE", "10",
                TODAY, null);
        var discount = new LinkedHashMap<String, Object>();
        bumps(softly, api, "Discount create", 1,
                () -> discount.putAll(successful(api.send("POST", "/api/staff/discounts", admin, body), 201)));
        bumps(softly, api, "Discount create replay", 0,
                () -> successful(api.send("POST", "/api/staff/discounts", admin, body), 200));
        String path = "/api/staff/discounts/" + discount.get("id");
        bumps(softly, api, "Discount value edit", 1,
                () -> discount.putAll(api.update(admin, discount, Map.of("value", "20"))));
        bumps(softly, api, "identical Discount update", 0,
                () -> discount.putAll(api.update(admin, discount, Map.of())));
        bumps(softly, api, "stale Discount update", 0, () -> assertError(api.send("PUT", path, admin,
                DiscountTestApi.updateBody(discount, Map.of("value", "30", "version", 0))), 409, "STALE_UPDATE"));

        // A change of kind, and the same body again with the version it was made from.
        var toFlat = DiscountTestApi.updateBody(discount, Map.of("kind", "FLAT", "value", "30.00"));
        bumps(softly, api, "Discount kind to FLAT", 1,
                () -> discount.putAll(successful(api.send("PUT", path, admin, toFlat), 200)));
        softly.assertThat(api.get(admin, product.get("id")).get("effectivePrice")).as("FLAT 30.00")
                .isEqualTo("70.00");
        var flat = new LinkedHashMap<>(discount);
        bumps(softly, api, "the same FLAT body with the old version", 0, () -> {
            var replay = successful(api.send("PUT", path, admin, toFlat), 200);
            softly.assertThat(replay).as("the replay is the same record").isEqualTo(flat);
        });
        bumps(softly, api, "Discount kind to PERCENTAGE", 1, () -> discount.putAll(
                api.update(admin, discount, Map.of("kind", "PERCENTAGE", "value", "20"))));
        softly.assertThat(api.get(admin, product.get("id")).get("effectivePrice")).as("PERCENTAGE 20")
                .isEqualTo("80.00");

        bumps(softly, api, "Discount above the price", 0, () -> assertError(api.send("PUT", path, admin,
                DiscountTestApi.updateBody(discount, Map.of("kind", "FLAT", "value", "500.00"))), 409,
                "DISCOUNT_EXCEEDS_PRICE"));
        bumps(softly, api, "Discount end", 1, () -> discount.putAll(api.end(admin, discount)));
        bumps(softly, api, "Discount end again", 0, () -> api.end(admin, discount));

        clearingAnEndDate(softly, api, admin);
    }

    /** A {@code PUT} without {@code endsOn}, or with it null, clears the end date once. */
    private static void clearingAnEndDate(SoftAssertions softly, DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
        var discount = new LinkedHashMap<>(api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY,
                TODAY.plusDays(1)));
        String path = "/api/staff/discounts/" + discount.get("id");
        var withoutEndsOn = DiscountTestApi.updateBody(discount, Map.of());
        withoutEndsOn.remove("endsOn");
        bumps(softly, api, "PUT without endsOn", 1,
                () -> discount.putAll(successful(api.send("PUT", path, admin, withoutEndsOn), 200)));
        softly.assertThat(storedEnd(api, discount)).as("stored end after a PUT without endsOn").isNull();
        bumps(softly, api, "the same PUT without endsOn again", 0,
                () -> successful(api.send("PUT", path, admin, withoutEndsOn), 200));
        bumps(softly, api, "end date set again", 1, () -> discount.putAll(
                api.update(admin, discount, Map.of("endsOn", TODAY.plusDays(1).toString()))));
        softly.assertThat(storedEnd(api, discount)).as("stored end date").isEqualTo(TODAY.plusDays(1).toString());
        var explicitNull = DiscountTestApi.updateBody(discount, Map.of());
        explicitNull.put("endsOn", null);
        bumps(softly, api, "explicit null endsOn", 1,
                () -> discount.putAll(successful(api.send("PUT", path, admin, explicitNull), 200)));
        softly.assertThat(storedEnd(api, discount)).as("stored end after an explicit null").isNull();
    }

    private static String storedEnd(DiscountTestApi api, Map<String, Object> discount) throws Exception {
        return api.database().single("SELECT ends_on::text FROM discounts WHERE id = ?", String.class,
                id(discount));
    }

    private static void imageCommands(SoftAssertions softly, DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
        String base = "/api/staff/products/" + product.get("id");
        byte[] png = ProductImageTestApi.png(3, 2);
        UUID first = UUID.randomUUID(), second = UUID.randomUUID(), third = UUID.randomUUID();

        bumps(softly, api, "image upload", 1, () -> assertThat(upload(api.application(), admin, product, first, png,
                Map.of("altText", "Front")).statusCode()).isEqualTo(201));
        bumps(softly, api, "upload replay", 0, () -> assertThat(upload(api.application(), admin, product, first, png,
                Map.of("altText", "Front")).statusCode()).isEqualTo(200));
        bumps(softly, api, "second upload", 1, () -> assertThat(upload(api.application(), admin, product, second, png,
                Map.of()).statusCode()).isEqualTo(201));
        bumps(softly, api, "alt text", 1, () -> successful(api.send("PUT", base + "/images/" + first, admin,
                Map.of("altText", "Side", "version", 0)), 200));
        // Alt text has no no-op check: every accepted command writes the row and bumps.
        bumps(softly, api, "the same alt text at the current version", 1, () -> successful(api.send("PUT",
                base + "/images/" + first, admin, Map.of("altText", "Side", "version", 1)), 200));
        bumps(softly, api, "stale alt text", 0, () -> assertError(api.send("PUT", base + "/images/" + first, admin,
                Map.of("altText", "Stale", "version", 0)), 409, "STALE_UPDATE"));
        bumps(softly, api, "reorder", 1, () -> successful(api.send("PUT", base + "/image-order", admin,
                Map.of("imageIds", List.of(second, first), "expectedImageIds", List.of(first, second))), 200));
        bumps(softly, api, "reorder to the same order", 0, () -> successful(api.send("PUT", base + "/image-order",
                admin, Map.of("imageIds", List.of(second, first), "expectedImageIds", List.of(second, first))), 200));
        bumps(softly, api, "replacement", 1, () -> assertThat(upload(api.application(), admin, product, third, png,
                Map.of("replaces", second.toString())).statusCode()).isEqualTo(201));
        bumps(softly, api, "image removal", 1, () -> assertThat(api.send("DELETE", base + "/images/" + first, admin,
                null).statusCode()).isEqualTo(204));
    }

    /** The category list, the category's first page, the Product's details and one more public read. */
    private static List<String> publicReads(Map<String, Object> category, Object productId, String fourth) {
        return List.of("/api/categories", "/api/categories/" + category.get("id") + "/products?page=0",
                "/api/products/" + productId, fourth);
    }

    private static long statements(DiscountTestApi api, Statistics statistics, String path) throws Exception {
        statistics.clear();
        ok(api, path);
        return statistics.getPrepareStatementCount();
    }
}
