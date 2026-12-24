package bd.mediwish.catalog;

import bd.mediwish.storage.StorageProperties;
import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.CRC32;

import static bd.mediwish.catalog.CatalogVersionIT.grant;
import static bd.mediwish.catalog.CatalogVersionIT.revoke;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Product images through real HTTP, PostgreSQL and run-owned filesystem storage, with their failures. */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class ProductImagesIT {
    @Test
    void durableUploadReplayAltOrderReplacementAndRemovalKeepPublicIdentitySafe(CapturedOutput output)
            throws Exception {
        try (var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            var actor = api.actor("MODERATOR");
            var category = api.category(actor, "Images " + UUID.randomUUID());
            UUID categoryId = UUID.fromString((String) category.get("id"));
            String product = (String) api.medicine(actor, categoryId).get("id");
            var firstId = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(3, 2);
            String fileName = "synthetic-person-01700000000.png";
            String privateAlt = "PRIVATE_ALT_SENTINEL_01700000000";
            var uploaded = images.upload(actor, product, firstId, png, "image/png", fileName,
                    Map.of("altText", "Front"));
            assertThat(uploaded.statusCode()).isEqualTo(201);
            var first = json(uploaded);
            assertThat(first).containsEntry("width", 3).containsEntry("height", 2).containsEntry("altText", "Front")
                    .containsEntry("position", 0);
            assertThat(first.keySet()).containsExactlyInAnyOrder("id", "url", "contentType", "width", "height",
                    "byteSize", "altText", "position", "version", "createdAt");
            var replay = images.upload(actor, product, firstId, png, "image/png", "different-name.png",
                    Map.of("altText", "Front"));
            assertThat(replay.statusCode()).isEqualTo(200);
            assertThat(json(replay)).isEqualTo(first);
            assertError(images.upload(actor, product, firstId, png, "image/png", "synthetic.png",
                    Map.of("altText", "Different")), 409, "ID_CONFLICT");
            byte[] stored = Files.readAllBytes(images.object(product, firstId, "png"));
            assertError(images.upload(actor, product, firstId, ProductImageTestApi.png(4, 2), "image/png",
                    "synthetic.png", Map.of("altText", "Front")), 409, "ID_CONFLICT");
            var withText = images.upload(actor, product, firstId, withTextChunk(png), "image/png", "synthetic.png",
                    Map.of("altText", "Front"));
            assertThat(withText.statusCode()).as("same picture with a text chunk").isEqualTo(200);
            assertThat(json(withText)).as("same picture with a text chunk").isEqualTo(first);
            assertThat(Files.readAllBytes(images.object(product, firstId, "png"))).isEqualTo(stored);

            String url = (String) first.get("url");
            var publicImage = images.publicImage("GET", url);
            assertThat(publicImage.statusCode()).isEqualTo(200);
            assertThat(publicImage.body()).isEqualTo(stored);
            assertThat(publicImage.headers().allValues("Cache-Control")).containsExactly("public, max-age=60");
            assertThat(publicImage.headers().firstValue("Content-Disposition")).hasValue("inline");
            assertThat(publicImage.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
            var head = images.publicImage("HEAD", url);
            assertThat(head.statusCode()).isEqualTo(200);
            assertThat(head.body()).isEmpty();
            assertThat(head.headers().firstValue("Content-Length"))
                    .hasValue(String.valueOf(publicImage.body().length));
            assertThat(images.publicImage("GET", url.replace(".png", ".jpg")).statusCode()).isEqualTo(404);
            var missingHead = images.publicImage("HEAD", url.replace(".png", ".jpg"));
            assertThat(missingHead.statusCode()).isEqualTo(404);
            assertThat(missingHead.headers().allValues("Cache-Control")).containsExactly("no-store");

            var secondId = UUID.randomUUID();
            assertThat(images.upload(actor, product, secondId, png, "image/png", fileName,
                    Map.of("altText", privateAlt)).statusCode()).isEqualTo(201);
            String base = "/api/staff/products/" + product;
            assertThat(api.send("PUT", base + "/images/" + firstId, actor,
                    Map.of("altText", "Side", "version", 0)).statusCode()).isEqualTo(200);
            assertError(api.send("PUT", base + "/images/" + firstId, actor, Map.of("altText", "Back", "version", 0)),
                    409, "STALE_UPDATE");
            var order = api.send("PUT", base + "/image-order", actor,
                    Map.of("imageIds", List.of(secondId, firstId), "expectedImageIds", List.of(firstId, secondId)));
            assertThat(order.statusCode()).isEqualTo(200);
            api.application().restart();
            var listed = api.send("GET", images.path(product), actor, null);
            assertThat(json(listed)).isEqualTo(json(order));
            assertThat(images.publicImage("GET", url).body()).isEqualTo(publicImage.body());
            // Pricing and deactivating the Product neither hides its images nor changes them.
            var admin = api.actor("ADMIN");
            var priced = api.price(admin, api.get(admin, product), "45.00", null);
            var active = api.edit(admin, priced, Map.of("active", true));
            assertThat(active).containsEntry("active", true);
            assertThat(api.edit(admin, active, Map.of("active", false))).containsEntry("active", false);
            assertThat(images.publicImage("GET", url).statusCode()).isEqualTo(200);
            assertThat(json(api.send("GET", images.path(product), actor, null))).isEqualTo(json(order));

            // A replay after an edit and a reorder is judged against the image as it is now.
            assertError(images.upload(actor, product, firstId, png, "image/png", "synthetic.png",
                    Map.of("altText", "Front")), 409, "ID_CONFLICT");
            var current = images.upload(actor, product, firstId, png, "image/png", "synthetic.png",
                    Map.of("altText", "Side"));
            assertThat(current.statusCode()).isEqualTo(200);
            assertThat(json(current)).containsEntry("position", 1).containsEntry("altText", "Side");

            var second = imageViews(json(listed)).getFirst();
            assertThat(second).containsEntry("id", secondId.toString()).containsEntry("altText", privateAlt);
            var noAlt = new LinkedHashMap<String, Object>();
            noAlt.put("altText", null);
            noAlt.put("version", second.get("version"));
            var cleared = api.send("PUT", base + "/images/" + secondId, actor, noAlt);
            assertThat(cleared.statusCode()).isEqualTo(200);
            assertThat(json(cleared)).containsEntry("altText", null)
                    .containsEntry("version", ((Number) second.get("version")).intValue() + 1);

            var replacement = UUID.randomUUID();
            var replaced = images.upload(actor, product, replacement, png, "image/png", "synthetic.png",
                    Map.of("replaces", firstId.toString()));
            assertThat(replaced.statusCode()).isEqualTo(201);
            assertThat(json(replaced)).as("the replacement takes the replaced position").containsEntry("position", 1);
            assertThat(Files.exists(images.object(product, firstId, "png"))).isFalse();
            assertThat(images.publicImage("GET", url).statusCode()).isEqualTo(404);
            assertError(images.upload(actor, product, firstId, png, "image/png", "synthetic.png", Map.of()),
                    409, "ID_CONFLICT");
            assertThat(api.send("DELETE", images.path(product) + "/" + replacement, actor, null).statusCode())
                    .isEqualTo(204);
            assertThat(Files.exists(images.object(product, replacement, "png"))).isFalse();
            assertThat(images.files()).isEqualTo(1);

            var bengali = images.upload(actor, product, UUID.randomUUID(), png, "image/png", "synthetic.png",
                    Map.of("altText", "  ওষুধের ছবি café  "));
            assertThat(bengali.statusCode()).isEqualTo(201);
            assertThat(json(bengali)).containsEntry("altText", "ওষুধের ছবি café");

            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(stored));
            for (var response : List.of(uploaded, replay, withText, listed, current, cleared, replaced, bengali)) {
                assertThat(response.body()).doesNotContain("object_key", "products/", "sha256", hash, fileName,
                        actor.token());
            }
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(actor.token(), fileName,
                    privateAlt, "ওষুধের ছবি", Base64.getEncoder().encodeToString(png), hash,
                    product + "/" + firstId));
        }
    }

    @Test
    void invalidUploadsAndCrossProductAttachmentWriteNeitherRowsNorObjects() throws Exception {
        try (var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            var actor = api.actor("ADMIN");
            var category = api.category(actor, "Invalid images " + UUID.randomUUID());
            var categoryId = UUID.fromString((String) category.get("id"));
            String product = (String) api.medicine(actor, categoryId).get("id");
            byte[] png = ProductImageTestApi.png(2, 2);
            for (byte[] bytes : new byte[][]{new byte[0], new byte[3_145_729], new byte[]{1, 2, 3},
                    Arrays.copyOf(png, 20), ProductImageTestApi.png(4097, 1)})
                assertError(images.upload(actor, product, UUID.randomUUID(), bytes, "image/png", "synthetic.png",
                        Map.of()), 400, "IMAGE_INVALID");
            assertError(images.upload(actor, product, UUID.randomUUID(), png, "image/jpeg", "synthetic.jpg",
                    Map.of()), 400, "IMAGE_INVALID");
            assertError(images.upload(actor, product, UUID.randomUUID(), png, "image/png", "synthetic.png",
                    Map.of("url", "http://127.0.0.1/private")), 400, "INVALID_REQUEST");
            assertError(images.upload(actor, product, UUID.randomUUID(), png, "image/png", null, Map.of()),
                    400, "INVALID_REQUEST");
            assertError(images.upload(actor, product, UUID.randomUUID(), new byte[2_621_440], "image/png", null,
                    Map.of()), 400, "IMAGE_INVALID");
            assertError(images.upload(actor, product, UUID.randomUUID(), png, "image/png", "synthetic.png",
                    Map.of("altText", "x".repeat(161))), 400, "INVALID_REQUEST");
            // A command field in the query string does not count.
            var withoutId = images.uploadRequest(actor, product, null, png, "image/png", "synthetic.png", Map.of());
            var queryRequest = HttpRequest.newBuilder(withoutId, (name, content) -> true)
                    .uri(api.application().uri(images.path(product) + "?id=" + UUID.randomUUID())).build();
            assertError(images.upload(queryRequest), 400, "INVALID_REQUEST");
            assertError(api.send("POST", images.path(product), actor, Map.of()), 415, "INVALID_REQUEST");

            byte[] large = Arrays.copyOf(png, 2_621_440);
            var anonymous = images.upload(null, product, UUID.randomUUID(), large, "image/png", "synthetic.png",
                    Map.of());
            assertError(anonymous, 401, "AUTHENTICATION_REQUIRED");
            assertThat(anonymous.headers().firstValue("WWW-Authenticate")).hasValue("Bearer");
            assertError(images.upload(api.actor("CUSTOMER"), product, UUID.randomUUID(), large, "image/png",
                    "synthetic.png", Map.of()), 403, "ACCESS_DENIED");
            assertError(images.upload(actor, product, UUID.randomUUID(), png, "image/png", "synthetic.png",
                    Map.of("replaces", UUID.randomUUID().toString())), 404, "NOT_FOUND");

            var unknown = UUID.randomUUID();
            var strayId = UUID.randomUUID();
            assertThat(api.send("GET", images.path(unknown), actor, null).statusCode())
                    .as("list for an unknown Product").isEqualTo(404);
            assertThat(images.upload(actor, unknown, strayId, png, "image/png", "synthetic.png", Map.of())
                    .statusCode()).as("upload for an unknown Product").isEqualTo(404);
            assertThat(api.send("PUT", "/api/staff/products/" + unknown + "/image-order", actor,
                    Map.of("imageIds", List.of(strayId), "expectedImageIds", List.of(strayId))).statusCode())
                    .as("reorder for an unknown Product").isEqualTo(404);
            assertThat(api.database().single("SELECT count(*) FROM product_images", Long.class)).isZero();
            assertThat(images.files()).isZero();

            var imageId = UUID.randomUUID();
            assertThat(images.upload(actor, product, imageId, png, "image/png", "synthetic.png", Map.of())
                    .statusCode()).isEqualTo(201);
            String row = imageRow(api.database(), imageId);
            byte[] stored = Files.readAllBytes(images.object(product, imageId, "png"));
            assertError(images.upload(actor, product, UUID.randomUUID(), new byte[]{1, 2, 3}, "image/png",
                    "synthetic.png", Map.of("replaces", imageId.toString())), 400, "IMAGE_INVALID");
            assertThat(imageRow(api.database(), imageId)).as("row after a refused replacement").isEqualTo(row);
            assertThat(Files.readAllBytes(images.object(product, imageId, "png"))).isEqualTo(stored);
            assertThat(api.database().single("SELECT count(*) FROM retired_product_image_ids", Long.class)).isZero();
            String other = (String) api.medicine(actor, categoryId).get("id");
            assertError(images.upload(actor, other, UUID.randomUUID(), png, "image/png", "synthetic.png",
                    Map.of("replaces", imageId.toString())), 404, "NOT_FOUND");
            assertError(api.send("DELETE", images.path(other) + "/" + imageId, actor, null), 404, "NOT_FOUND");
            assertThat(images.files()).isEqualTo(1);
        }
    }

    @Test
    void aStorageOutageKeepsTheOldImageAndTheRetryReplacesItOnce() throws Exception {
        try (var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            var actor = api.actor("ADMIN");
            var category = api.category(actor, "Outage " + UUID.randomUUID());
            String product = (String) api.medicine(actor, UUID.fromString((String) category.get("id"))).get("id");
            var id = UUID.randomUUID();
            var uploaded = images.upload(actor, product, id, ProductImageTestApi.png(2, 2), "image/png",
                    "synthetic.png", Map.of());
            assertThat(uploaded.statusCode()).isEqualTo(201);
            Path object = images.object(product, id, "png");
            Path directory = object.getParent();
            Path aside = directory.resolveSibling(product + "-aside");
            byte[] stored = Files.readAllBytes(object);
            var list = json(api.send("GET", images.path(product), actor, null));
            String row = imageRow(api.database(), id);
            var replacement = UUID.randomUUID();
            byte[] other = ProductImageTestApi.png(3, 2);
            var fields = Map.of("replaces", id.toString());

            Files.move(directory, aside);
            try {
                Files.writeString(directory, "run-owned obstruction");
                assertError(images.upload(actor, product, replacement, other, "image/png", "synthetic.png", fields),
                        503, "STORAGE_UNAVAILABLE");
                assertThat(json(api.send("GET", images.path(product), actor, null))).isEqualTo(list);
                assertThat(imageRow(api.database(), id)).isEqualTo(row);
                assertThat(Files.readAllBytes(aside.resolve(object.getFileName()))).isEqualTo(stored);
            } finally {
                Files.deleteIfExists(directory);
                Files.move(aside, directory);
            }

            var retried = images.upload(actor, product, replacement, other, "image/png", "synthetic.png", fields);
            assertThat(retried.statusCode()).isEqualTo(201);
            assertThat(json(retried)).containsEntry("position", json(uploaded).get("position"));
            var again = images.upload(actor, product, replacement, other, "image/png", "synthetic.png", fields);
            assertThat(again.statusCode()).isEqualTo(200);
            assertThat(json(again)).isEqualTo(json(retried));
            assertThat(api.database().single("SELECT count(*) FROM product_images", Long.class)).isOne();
            assertThat(images.files()).isOne();
            assertThat(images.publicImage("GET", (String) json(uploaded).get("url")).statusCode()).isEqualTo(404);
        }
    }

    @Test void listAndUploadStatementCountsStayBoundedAsImagesGrow() throws Exception {
        try(var api=ProductImageTestApi.start()) {
            var admin=api.catalog.actor("ADMIN");
            var category=api.catalog.category(admin,"Image query category");
            var product=api.catalog.equipment(admin,UUID.fromString((String)category.get("id")));
            Object productId=product.get("id");
            byte[] bytes=ProductImageTestApi.png(2,2);
            var statistics=api.catalog.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            api.catalog.send("GET",api.path(productId),admin,null);
            statistics.clear();
            assertThat(api.upload(admin,productId,UUID.randomUUID(),bytes,"image/png","fixture.png",Map.of()).statusCode()).isEqualTo(201);
            long firstUpload=statistics.getPrepareStatementCount();
            statistics.clear();
            var one=api.catalog.send("GET",api.path(productId),admin,null);
            assertThat(one.statusCode()).isEqualTo(200);
            assertThat(json(one).get("images")).asList().hasSize(1);
            long oneList=statistics.getPrepareStatementCount();
            for(int n=1;n<7;n++)
                assertThat(api.upload(admin,productId,UUID.randomUUID(),bytes,"image/png","fixture.png",Map.of()).statusCode()).isEqualTo(201);
            statistics.clear();
            assertThat(api.upload(admin,productId,UUID.randomUUID(),bytes,"image/png","fixture.png",Map.of()).statusCode()).isEqualTo(201);
            long eighthUpload=statistics.getPrepareStatementCount();
            statistics.clear();
            var eight=api.catalog.send("GET",api.path(productId),admin,null);
            assertThat(eight.statusCode()).isEqualTo(200);
            assertThat(json(eight).get("images")).asList().hasSize(8);
            long eightList=statistics.getPrepareStatementCount();
            assertThat(eightList).isPositive().isLessThanOrEqualTo(16).isEqualTo(oneList);
            assertThat(eighthUpload).isPositive().isLessThanOrEqualTo(24).isLessThanOrEqualTo(firstUpload+1);
            // Authentication is included in prepared counts; Hibernate reports HQL keys for the single image collection select.
            long imageSelects=java.util.Arrays.stream(statistics.getQueries())
                    .filter(query->query.contains("FROM ProductImage ") && query.contains("ORDER BY p.displayOrder"))
                    .mapToLong(query->statistics.getQueryStatistics(query).getExecutionCount()).sum();
            assertThat(imageSelects).as("R1 performs exactly one image collection select").isEqualTo(1);
            System.out.printf("T15 SQL counts: list1=%d list8=%d upload1=%d upload8=%d imageCollectionSelects=%d%n",
                    oneList,eightList,firstUpload,eighthUpload,imageSelects);
        }
    }

    @Test void crossProductCommandsAndRemovalNeverTouchAnotherProductsImages() throws Exception {
        try (var images = ProductImageTestApi.start()) {
            var api = images.catalog; var actor = api.actor("MODERATOR");
            UUID category = UUID.fromString((String) api.category(actor, "Ownership " + UUID.randomUUID()).get("id"));
            String a = (String) api.medicine(actor, category).get("id");
            String b = (String) api.medicine(actor, category).get("id");
            UUID imageA = UUID.randomUUID(), imageB = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(3, 2);
            assertThat(images.upload(actor,a,imageA,png,"image/png","synthetic.png",Map.of()).statusCode()).isEqualTo(201);
            assertThat(images.upload(actor,b,imageB,png,"image/png","synthetic.png",Map.of()).statusCode()).isEqualTo(201);
            var beforeA = json(api.send("GET",images.path(a),actor,null));
            var beforeB = json(api.send("GET",images.path(b),actor,null));
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(images.object(a,imageA,"png")));
            assertError(images.upload(actor,b,UUID.randomUUID(),png,"image/png","synthetic.png",Map.of("replaces",imageA.toString())),404,"NOT_FOUND");
            assertError(api.send("PUT",images.path(b)+"/"+imageA,actor,Map.of("altText","Other","version",0)),404,"NOT_FOUND");
            assertError(api.send("DELETE",images.path(b)+"/"+imageA,actor,null),404,"NOT_FOUND");
            assertError(api.send("PUT","/api/staff/products/"+b+"/image-order",actor,Map.of("imageIds",List.of(imageA),"expectedImageIds",List.of(imageA))),409,"STALE_UPDATE");
            assertThat(json(api.send("GET",images.path(a),actor,null))).isEqualTo(beforeA);
            assertThat(json(api.send("GET",images.path(b),actor,null))).isEqualTo(beforeB);
            UUID replacement = UUID.randomUUID();
            assertThat(images.upload(actor,b,replacement,png,"image/png","synthetic.png",Map.of("replaces",imageB.toString())).statusCode()).isEqualTo(201);
            assertThat(api.send("DELETE",images.path(b)+"/"+replacement,actor,null).statusCode()).isEqualTo(204);
            assertThat(json(api.send("GET",images.path(a),actor,null))).isEqualTo(beforeA);
            assertThat(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(images.object(a,imageA,"png")))).isEqualTo(hash);
            assertThat(images.files()).isOne();
        }
    }

    @Test void anotherNamespaceAndPlantedProductionObjectAreNeverFallbackSources() throws Exception {
        try (var images = ProductImageTestApi.start(); var client = HttpClient.newHttpClient()) {
            var api = images.catalog; var actor = api.actor("ADMIN");
            UUID category = UUID.fromString((String) api.category(actor,"Isolation "+UUID.randomUUID()).get("id"));
            String product = (String) api.medicine(actor,category).get("id"); UUID id = UUID.randomUUID();
            var uploaded = images.upload(actor,product,id,ProductImageTestApi.png(2,2),"image/png","synthetic.png",Map.of());
            assertThat(uploaded.statusCode()).isEqualTo(201); String url = (String) json(uploaded).get("url");
            var storage = api.application().bean(StorageProperties.class);
            String namespace = "test-it-"+UUID.randomUUID().toString().replace("-", "");
            Path secondRoot = Path.of(storage.localRoot(),namespace);
            Path plantedRoot = Path.of(storage.localRoot(),"prod-"+UUID.randomUUID().toString().replace("-", "").substring(0,12));
            try {
                var properties = new HashMap<>(api.database().applicationProperties());
                properties.put("app.storage.namespace",namespace);
                try (var second = TestApplication.start(properties)) {
                    var reply = client.send(HttpRequest.newBuilder(second.uri(url)).GET().build(),HttpResponse.BodyHandlers.ofByteArray());
                    assertThat(reply.statusCode()).isEqualTo(404);
                    assertThat(Files.exists(secondRoot)).isFalse();
                }
                Path planted = plantedRoot.resolve("products").resolve(product).resolve(id+".png");
                Files.createDirectories(planted.getParent()); Files.writeString(planted,"PRIVATE_PRODUCTION_SENTINEL");
                Files.delete(images.object(product,id,"png"));
                var absent = images.publicImage("GET",url);
                assertThat(absent.statusCode()).isEqualTo(404);
                assertThat(new String(absent.body(),java.nio.charset.StandardCharsets.UTF_8)).doesNotContain("PRIVATE_PRODUCTION_SENTINEL");
                assertThat(api.database().single("SELECT count(*) FROM product_images WHERE id = ?",Long.class,id)).isOne();
                assertThat(Files.readString(planted)).isEqualTo("PRIVATE_PRODUCTION_SENTINEL");
            } finally { removeTree(secondRoot); removeTree(plantedRoot); }
        }
    }

    @Test
    void deletionFailureAndRollbackCompensationRemainBounded(CapturedOutput output) throws Exception {
        try (var images = ProductImageTestApi.start(); var client = HttpClient.newHttpClient()) {
            var api = images.catalog;
            var actor = api.actor("ADMIN");
            UUID category = UUID.fromString((String) api.category(actor, "Faults " + UUID.randomUUID()).get("id"));
            String product = (String) api.medicine(actor, category).get("id");
            byte[] png = ProductImageTestApi.png(2, 2);
            UUID removed = UUID.randomUUID();
            var uploaded = images.upload(actor, product, removed, png, "image/png", "synthetic.png", Map.of());
            assertThat(uploaded.statusCode()).isEqualTo(201);
            try (var failing = TestApplication.start(api.database().applicationProperties(), FaultStorage.class)) {
                var faults = failing.bean(Faults.class);
                faults.failDelete = true;
                var deletion = failing.send("DELETE", images.path(product) + "/" + removed,
                        Map.of("Authorization", "Bearer " + actor.token()), null);
                assertThat(deletion.statusCode()).isEqualTo(204);
                assertThat(images.publicImage("GET", (String) json(uploaded).get("url")).statusCode()).isEqualTo(404);
                assertThat(Files.exists(images.object(product, removed, "png"))).isTrue();
                assertThat(retired(api.database(), removed)).isOne();

                // The old file cannot be deleted during a replacement either.
                UUID old = UUID.randomUUID();
                var kept = images.upload(actor, product, old, png, "image/png", "synthetic.png", Map.of());
                assertThat(kept.statusCode()).isEqualTo(201);
                var replaced = sendTo(failing, client, images, images.uploadRequest(actor, product, UUID.randomUUID(),
                        png, "image/png", "synthetic.png", Map.of("replaces", old.toString())), product);
                assertThat(replaced.statusCode()).isEqualTo(201);
                assertThat(images.publicImage("GET", (String) json(kept).get("url")).statusCode()).isEqualTo(404);
                assertThat(retired(api.database(), old)).isOne();

                for (boolean deleteFailure : new boolean[]{false, true}) {
                    faults.failDelete = deleteFailure;
                    faults.rollback = true;
                    UUID id = UUID.randomUUID();
                    var reply = sendTo(failing, client, images, images.uploadRequest(actor, product, id, png,
                            "image/png", "synthetic-person-01700000000.png",
                            Map.of("altText", "PRIVATE_FAULT_ALT")), product);
                    assertError(reply, 503, "STORAGE_UNAVAILABLE");
                    assertThat(api.database().single("SELECT count(*) FROM product_images WHERE id = ?",
                            Long.class, id)).isZero();
                    assertThat(Files.exists(images.object(product, id, "png"))).isEqualTo(deleteFailure);
                    assertThat(reply.body()).doesNotContain("PRIVATE_FAULT_ALT", "products/", "object_key", "sha256");
                }
                assertThat(output.getAll()).contains("StorageUnavailableException").doesNotContain(
                        "PRIVATE_FAULT_DETAIL", "PRIVATE_FAULT_ALT", actor.token(),
                        "synthetic-person-01700000000.png");
            }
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

    /** Sends an already built upload to another instance over the same database and storage. */
    private static HttpResponse<String> sendTo(TestApplication target, HttpClient client, ProductImageTestApi images,
                                               HttpRequest original, Object product) throws Exception {
        var request = HttpRequest.newBuilder(target.uri(images.path(product)))
                .POST(original.bodyPublisher().orElseThrow());
        original.headers().map().forEach((name, values) -> values.forEach(value -> request.header(name, value)));
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static long retired(TestDatabase database, UUID imageId) throws Exception {
        return database.single("SELECT count(*) FROM retired_product_image_ids WHERE id = ?", Long.class, imageId);
    }

    private static String imageRow(TestDatabase database, UUID imageId) throws Exception {
        return database.single("SELECT r::text FROM product_images r WHERE id = ?", String.class, imageId);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> imageViews(Map<String, Object> list) {
        return (List<Map<String, Object>>) list.get("images");
    }

    /** The same picture with a text chunk after the 33 bytes of the PNG signature and header. */
    private static byte[] withTextChunk(byte[] png) throws Exception {
        byte[] type = "tEXt".getBytes(StandardCharsets.US_ASCII);
        byte[] payload = "Comment\0synthetic".getBytes(StandardCharsets.US_ASCII);
        var out = new ByteArrayOutputStream();
        out.write(png, 0, 33);
        var data = new DataOutputStream(out);
        data.writeInt(payload.length);
        data.write(type);
        data.write(payload);
        var crc = new CRC32();
        crc.update(type);
        crc.update(payload);
        data.writeInt((int) crc.getValue());
        out.write(png, 33, png.length - 33);
        return out.toByteArray();
    }

    private static long imageRows(TestDatabase database, UUID productId) throws Exception {
        return database.single("SELECT count(*) FROM product_images WHERE product_id = ?", Long.class, productId);
    }

    static final class Faults { volatile boolean rollback; volatile boolean failDelete; }
    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods=false)
    static class FaultStorage {
        @org.springframework.context.annotation.Bean Faults faults() { return new Faults(); }
        @org.springframework.context.annotation.Bean static org.springframework.beans.factory.config.BeanPostProcessor faultStorage(Faults faults) {
            return new org.springframework.beans.factory.config.BeanPostProcessor() {
                @Override public Object postProcessAfterInitialization(Object bean,String name) {
                    if (!(bean instanceof bd.mediwish.storage.ObjectStorage delegate)) return bean;
                    return new bd.mediwish.storage.ObjectStorage() {
                        @Override public PutResult put(String key,byte[] bytes) {
                            var result=delegate.put(key,bytes);
                            if (faults.rollback) {
                                faults.rollback=false;
                                org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(new org.springframework.transaction.support.TransactionSynchronization() {
                                    @Override public void beforeCommit(boolean readOnly) { throw new bd.mediwish.storage.StorageUnavailableException(); }
                                });
                            }
                            return result;
                        }
                        @Override public java.util.Optional<StoredObject> get(String key) { return delegate.get(key); }
                        @Override public void delete(String key) {
                            if (faults.failDelete) {
                                var failure=new bd.mediwish.storage.StorageUnavailableException();
                                failure.initCause(new IllegalStateException("PRIVATE_FAULT_DETAIL "+key));
                                throw failure;
                            }
                            delegate.delete(key);
                        }
                    };
                }
            };
        }
    }
    private static void removeTree(Path root) throws Exception {
        if (!Files.exists(root)) return;
        try (var paths=Files.walk(root)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }
}
