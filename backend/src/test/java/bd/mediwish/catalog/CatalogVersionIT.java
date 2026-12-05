package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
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

import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static bd.mediwish.catalog.PublicCatalogIT.category;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.read;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T5 (I1 backend half): every writing catalog command raises the committed catalog version by exactly one
 * through the real staff API; no-ops, replays and rejected commands leave it alone; the version is never held in
 * memory; and the version route and the four cached reads keep their contracts.
 */
@Tag("integration")
class CatalogVersionIT {
    static final String VERSION = "/api/catalog/version";

    @Test
    void productAndCategoryCommandsBumpOnceAndNoOpsReplaysAndRejectionsDoNot() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var customer = api.actor("CUSTOMER");

            var created = new LinkedHashMap<String, Object>();
            bumps(api, 1, () -> created.putAll(category(api, admin, "Version " + token())));
            bumps(api, 0, () -> successful(api.send("POST", "/api/staff/categories", admin,
                    Map.of("id", created.get("id"), "name", created.get("name"))), 200));
            var category = new LinkedHashMap<>(created);
            bumps(api, 1, () -> category.putAll(successful(api.send("PUT", "/api/staff/categories/" + category.get("id"),
                    admin, Map.of("name", "Renamed " + token(), "active", true, "version", category.get("version"))), 200)));
            bumps(api, 0, () -> successful(api.send("PUT", "/api/staff/categories/" + category.get("id"), admin,
                    Map.of("name", category.get("name"), "active", true, "version", category.get("version"))), 200));
            bumps(api, 0, () -> assertError(api.send("PUT", "/api/staff/categories/" + category.get("id"), admin,
                    Map.of("name", "Stale " + token(), "active", true, "version", 0)), 409, "STALE_UPDATE"));
            var other = category(api, admin, "Version other " + token());

            var draft = CatalogTestApi.draft("EQUIPMENT", id(category));
            var product = new LinkedHashMap<String, Object>();
            bumps(api, 1, () -> product.putAll(successful(api.send("POST", "/api/staff/products", admin, draft), 201)));
            bumps(api, 0, () -> successful(api.send("POST", "/api/staff/products", admin, draft), 200));
            bumps(api, 1, () -> product.putAll(api.price(admin, product, "120.00")));
            bumps(api, 0, () -> product.putAll(api.price(admin, product, "120.00")));
            bumps(api, 1, () -> product.putAll(api.edit(admin, product, Map.of("name", "Edited " + token()))));
            bumps(api, 0, () -> product.putAll(api.edit(admin, product, Map.of())));
            bumps(api, 1, () -> product.putAll(api.edit(admin, product, Map.of("active", true))));
            bumps(api, 1, () -> product.putAll(api.edit(admin, product, Map.of("categoryId", other.get("id")))));
            bumps(api, 1, () -> product.putAll(api.edit(admin, product, Map.of("active", false))));

            String path = "/api/staff/products/" + product.get("id");
            bumps(api, 0, () -> assertError(api.send("PUT", path, admin,
                    CatalogTestApi.catalogBody(product, Map.of("name", "Stale " + token(), "version", 0))),
                    409, "STALE_UPDATE"));
            bumps(api, 0, () -> assertError(api.send("PUT", path, admin,
                    CatalogTestApi.catalogBody(product, Map.of("name", ""))), 400, "INVALID_REQUEST"));
            bumps(api, 0, () -> assertThat(api.send("PUT", path, customer,
                    CatalogTestApi.catalogBody(product, Map.of("name", "Denied " + token()))).statusCode())
                    .isEqualTo(403));
            bumps(api, 0, () -> assertThat(api.send("PUT", path, (CatalogTestApi.Actor) null,
                    CatalogTestApi.catalogBody(product, Map.of("name", "Anonymous " + token()))).statusCode())
                    .isEqualTo(401));
        }
    }

    @Test
    void discountCommandsBumpOnceAndNoOpsReplaysAndRejectionsDoNot() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var body = DiscountTestApi.createBody(UUID.randomUUID(), "PRODUCT", id(product), "PERCENTAGE", "10",
                    TODAY, null);
            var discount = new LinkedHashMap<String, Object>();

            bumps(api, 1, () -> discount.putAll(successful(api.send("POST", "/api/staff/discounts", admin, body), 201)));
            bumps(api, 0, () -> successful(api.send("POST", "/api/staff/discounts", admin, body), 200));
            bumps(api, 1, () -> discount.putAll(api.update(admin, discount, Map.of("value", "20"))));
            bumps(api, 0, () -> discount.putAll(api.update(admin, discount, Map.of())));
            bumps(api, 0, () -> assertError(api.send("PUT", "/api/staff/discounts/" + discount.get("id"), admin,
                    DiscountTestApi.updateBody(discount, Map.of("value", "30", "version", 0))), 409, "STALE_UPDATE"));
            bumps(api, 0, () -> assertError(api.send("PUT", "/api/staff/discounts/" + discount.get("id"), admin,
                    DiscountTestApi.updateBody(discount, Map.of("kind", "FLAT", "value", "500.00"))), 409,
                    "DISCOUNT_EXCEEDS_PRICE"));
            bumps(api, 1, () -> discount.putAll(api.end(admin, discount)));
            bumps(api, 0, () -> api.end(admin, discount));
        }
    }

    @Test
    void imageCommandsBumpOnceAndReplaysAndUnchangedOrdersDoNot() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            String base = "/api/staff/products/" + product.get("id");
            byte[] png = ProductImageTestApi.png(3, 2);
            UUID first = UUID.randomUUID(), second = UUID.randomUUID(), third = UUID.randomUUID();

            bumps(api, 1, () -> assertThat(upload(api.application(), admin, product, first, png, Map.of("altText", "Front"))
                    .statusCode()).isEqualTo(201));
            bumps(api, 0, () -> assertThat(upload(api.application(), admin, product, first, png, Map.of("altText", "Front"))
                    .statusCode()).isEqualTo(200));
            bumps(api, 1, () -> assertThat(upload(api.application(), admin, product, second, png, Map.of()).statusCode())
                    .isEqualTo(201));
            bumps(api, 1, () -> successful(api.send("PUT", base + "/images/" + first, admin,
                    Map.of("altText", "Side", "version", 0)), 200));
            // Alt text has no no-op check: every accepted command writes the row and bumps.
            bumps(api, 1, () -> successful(api.send("PUT", base + "/images/" + first, admin,
                    Map.of("altText", "Side", "version", 1)), 200));
            bumps(api, 0, () -> assertError(api.send("PUT", base + "/images/" + first, admin,
                    Map.of("altText", "Stale", "version", 0)), 409, "STALE_UPDATE"));
            bumps(api, 1, () -> successful(api.send("PUT", base + "/image-order", admin,
                    Map.of("imageIds", List.of(second, first), "expectedImageIds", List.of(first, second))), 200));
            bumps(api, 0, () -> successful(api.send("PUT", base + "/image-order", admin,
                    Map.of("imageIds", List.of(second, first), "expectedImageIds", List.of(second, first))), 200));
            bumps(api, 1, () -> assertThat(upload(api.application(), admin, product, third, png,
                    Map.of("replaces", second.toString())).statusCode()).isEqualTo(201));
            bumps(api, 1, () -> assertThat(api.send("DELETE", base + "/images/" + first, admin, null).statusCode())
                    .isEqualTo(204));
        }
    }

    @Test
    void anImportBumpsOnceForAllItsRowsAndAnUnchangedOrReplayedImportDoesNot() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            String categoryName = "Import version " + UUID.randomUUID();
            api.category(moderator, categoryName);
            UUID categoryId = api.database().single("SELECT id FROM product_categories WHERE name = ?", UUID.class,
                    categoryName);
            var a = api.equipment(moderator, categoryId);
            var b = api.equipment(moderator, categoryId);
            byte[] writing = csv(List.of(updateRow(a, Map.of("name", "Imported A " + token())),
                    updateRow(b, Map.of("name", "Imported B " + token())),
                    createRow("EQUIPMENT", "Imported C " + token(), categoryName)));
            UUID importId = UUID.randomUUID();

            long before = version(api.application());
            var applied = report(imports.apply(moderator, importId, "writing.csv", writing));
            assertThat(applied).containsEntry("applied", true).containsEntry("updated", 2).containsEntry("created", 1);
            assertThat(version(api.application())).isEqualTo(before + 1);

            assertThat(report(imports.apply(moderator, importId, "writing.csv", writing))).isEqualTo(applied);
            assertThat(version(api.application())).isEqualTo(before + 1);

            byte[] unchanged = csv(List.of(updateRow(api.get(moderator, a.get("id")), Map.of()),
                    updateRow(api.get(moderator, b.get("id")), Map.of())));
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "unchanged.csv", unchanged)))
                    .containsEntry("applied", true).containsEntry("unchanged", 2).containsEntry("updated", 0);
            assertThat(version(api.application())).isEqualTo(before + 1);

            byte[] problem = csv(List.of(updateRow(api.get(moderator, a.get("id")), Map.of("name", "Problem " + token())),
                    updateRow(b, Map.of("name", "Stale " + token()))));
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "problem.csv", problem)))
                    .containsEntry("applied", false);
            assertThat(version(api.application())).isEqualTo(before + 1);
        }
    }

    @Test
    void theVersionIsReadFromTheTableOnEveryRequestAndSurvivesARestart() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            api.category(admin);
            var current = versionView(api);
            assertThat(current.get("version")).isEqualTo("1");

            api.restart(TODAY);
            assertThat(versionView(api)).isEqualTo(current);

            assertThat(api.database().update("UPDATE catalog_version SET version = 4242 WHERE id = 1")).isOne();
            assertThat(versionView(api)).containsEntry("version", "4242")
                    .containsEntry("generation", current.get("generation"));
            api.category(admin);
            assertThat(versionView(api)).containsEntry("version", "4243");
        }
    }

    @Test
    void theVersionRouteAndTheFourCachedReadsKeepTheirContracts() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = category(api, admin, "Contract " + token());
            var product = listed(api, admin, "EQUIPMENT", id(category), Map.of(), "80.00");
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

            for (String path : List.of("/api/categories", "/api/categories/" + category.get("id") + "/products?page=0",
                    "/api/products/" + product.get("id"), "/api/discounted-products")) {
                var plain = read(api, path);
                var keyed = read(api, path + (path.contains("?") ? "&" : "?") + "cv=" + cv);
                assertThat(plain.statusCode()).as(path).isEqualTo(200);
                assertThat(keyed.statusCode()).as(path).isEqualTo(200);
                assertThat(keyed.body()).as(path).isEqualTo(plain.body());
                assertThat(keyed.headers().allValues("Cache-Control")).as(path)
                        .isEqualTo(plain.headers().allValues("Cache-Control")).containsExactly("no-store");
            }
        }
    }

    // ---- Helpers shared with the other Ticket 20 suites ----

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

    /** Runs one command and asserts the version moved by exactly {@code expected}. */
    static void bumps(DiscountTestApi api, long expected, Command command) throws Exception {
        long before = version(api);
        command.run();
        assertThat(version(api)).as("catalog version change").isEqualTo(before + expected);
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
}
