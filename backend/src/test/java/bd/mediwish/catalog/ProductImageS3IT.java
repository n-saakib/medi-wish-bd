package bd.mediwish.catalog;

import bd.mediwish.storage.LocalObjectStorage;
import bd.mediwish.storage.ObjectStorage;
import bd.mediwish.storage.StorageProperties;
import bd.mediwish.testsupport.FakeAws;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import javax.imageio.ImageIO;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 79: Product images with provider {@code s3}, over real HTTP and PostgreSQL against {@link FakeAws}. */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class ProductImageS3IT {
    /** Keys and a region given in every other way, none of which the application may use. */
    private static final List<String> PLANTED = List.of("t79-planted-key-id", "t79-planted-secret",
            "t79-planted-token", "t79-planted-profile-id", "t79-planted-profile-secret", "zz-planted-1");

    @Test
    @Tag("sanity")
    void theImageJourneyRunsInS3WithOnlyTheInstanceRole(CapturedOutput output, @TempDir Path directory)
            throws Exception {
        try (var aws = FakeAws.start(); var images = ProductImageTestApi.start()) {
            plantOtherCredentials(aws, directory);
            var api = images.catalog;
            api.application().restart(aws.settings());
            var actor = api.actor("ADMIN");
            String product = product(api, actor);
            UUID first = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(3, 2);
            var front = Map.of("altText", "Front");

            var uploaded = images.upload(actor, product, first, png, "image/png", "synthetic.png", front);
            assertThat(uploaded.statusCode()).isEqualTo(201);
            String firstObject = object(api, product, first);
            assertThat(aws.objects()).containsOnlyKeys(firstObject);
            byte[] stored = aws.objects().get(firstObject);
            var decoded = ImageIO.read(new ByteArrayInputStream(stored));
            assertThat(decoded.getWidth()).isEqualTo(3);
            assertThat(decoded.getHeight()).isEqualTo(2);
            var replay = images.upload(actor, product, first, png, "image/png", "synthetic.png", front);
            assertThat(replay.statusCode()).isEqualTo(200);
            assertThat(json(replay)).isEqualTo(json(uploaded));
            var otherText = images.upload(actor, product, first, png, "image/png", "synthetic.png",
                    Map.of("altText", "Different"));
            assertError(otherText, 409, "ID_CONFLICT");
            var otherPicture = images.upload(actor, product, first, ProductImageTestApi.png(4, 2), "image/png",
                    "synthetic.png", front);
            assertError(otherPicture, 409, "ID_CONFLICT");
            assertThat(aws.objects()).containsOnlyKeys(firstObject);
            assertThat(aws.objects().get(firstObject)).isEqualTo(stored);

            String firstUrl = (String) json(uploaded).get("url");
            var publicImage = images.publicImage("GET", firstUrl);
            assertThat(publicImage.statusCode()).isEqualTo(200);
            assertThat(publicImage.body()).isEqualTo(stored);
            assertThat(publicImage.headers().allValues("Cache-Control")).containsExactly("public, max-age=60");
            assertThat(publicImage.headers().firstValue("Content-Type")).hasValue("image/png");
            assertThat(publicImage.headers().firstValue("Content-Disposition")).hasValue("inline");
            assertThat(publicImage.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
            var head = images.publicImage("HEAD", firstUrl);
            assertThat(head.statusCode()).isEqualTo(200);
            assertThat(head.body()).isEmpty();
            assertThat(head.headers().firstValue("Content-Length")).hasValue(String.valueOf(stored.length));

            // Different bytes already at a new image's key: S3 itself refuses the write.
            UUID taken = UUID.randomUUID();
            byte[] planted = "planted bytes".getBytes(StandardCharsets.UTF_8);
            aws.objects().put(object(api, product, taken), planted);
            var refused = images.upload(actor, product, taken, png, "image/png", "synthetic.png", Map.of());
            assertError(refused, 409, "ID_CONFLICT");
            assertThat(aws.objects().remove(object(api, product, taken))).isEqualTo(planted);
            assertThat(rows(api, taken)).isZero();

            UUID second = UUID.randomUUID();
            var replaced = images.upload(actor, product, second, png, "image/png", "synthetic.png",
                    Map.of("replaces", first.toString()));
            assertThat(replaced.statusCode()).isEqualTo(201);
            assertThat(aws.objects()).containsOnlyKeys(object(api, product, second));
            var oldAddress = get(api, firstUrl);
            assertError(oldAddress, 404, "NOT_FOUND");
            var removed = api.send("DELETE", images.path(product) + "/" + second, actor, null);
            assertThat(removed.statusCode()).isEqualTo(204);
            assertThat(aws.objects()).isEmpty();
            var removedAddress = get(api, (String) json(replaced).get("url"));
            assertError(removedAddress, 404, "NOT_FOUND");

            UUID third = UUID.randomUUID();
            var kept = images.upload(actor, product, third, png, "image/png", "synthetic.png", Map.of());
            assertThat(kept.statusCode()).isEqualTo(201);
            assertThat(aws.objects().remove(object(api, product, third))).isNotNull();
            var lost = get(api, (String) json(kept).get("url"));
            assertError(lost, 404, "NOT_FOUND");
            assertThat(rows(api, third)).isOne();
            assertThat(output.getAll()).contains("Product image object missing");

            assertThat(images.files()).as("nothing on the local disk").isZero();
            assertThat(aws.requests()).filteredOn(FakeAws.Request::isS3).isNotEmpty().allSatisfy(request -> {
                assertThat(request.authorization())
                        .startsWith("AWS4-HMAC-SHA256 Credential=" + FakeAws.ACCESS_KEY_ID + "/")
                        .contains("/" + FakeAws.REGION + "/s3/aws4_request");
                assertThat(request.securityToken()).isEqualTo(FakeAws.SESSION_TOKEN);
            });
            assertOmits("requests to the fake", aws.requests().toString(), PLANTED);

            for (var response : List.of(uploaded, replay, otherText, otherPicture, refused, replaced, oldAddress,
                    removed, removedAddress, kept, lost)) {
                assertOmits(response, secrets());
            }
            assertOmits("public image headers", publicImage.headers().map() + " " + head.headers().map(), secrets());
            assertOmits("captured output", output.getAll(), secrets());
        }
    }

    @Test
    void anS3RefusalOutageOrStallEndsInTimeWithoutDetail(CapturedOutput output) throws Exception {
        try (var aws = FakeAws.start(); var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            aws.stallMetadata();
            api.application().restart(aws.settings());
            var actor = api.actor("ADMIN");
            String product = product(api, actor);
            UUID first = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(2, 2);

            var noCredentials = inTime(() -> images.upload(actor, product, first, png, "image/png",
                    "synthetic.png", Map.of()));
            assertError(noCredentials, 503, "STORAGE_UNAVAILABLE");
            assertThat(rows(api, first)).isZero();
            aws.clearFaults();
            var uploaded = inTime(() -> images.upload(actor, product, first, png, "image/png", "synthetic.png",
                    Map.of()));
            assertThat(uploaded.statusCode()).isEqualTo(201);

            String url = (String) json(uploaded).get("url");
            String oldObject = object(api, product, first);
            byte[] old = aws.objects().get(oldObject);
            var list = json(api.send("GET", images.path(product), actor, null));
            UUID replacement = UUID.randomUUID();
            String newObject = object(api, product, replacement);
            byte[] other = ProductImageTestApi.png(3, 2);
            Callable<HttpResponse<String>> replace = () -> images.upload(actor, product, replacement, other,
                    "image/png", "synthetic.png", Map.of("replaces", first.toString()));

            aws.fail("PUT", 503, "SlowDown", FakeAws.ALWAYS);
            var refusedPut = inTime(replace);
            assertError(refusedPut, 503, "STORAGE_UNAVAILABLE");
            assertThat(json(api.send("GET", images.path(product), actor, null))).isEqualTo(list);
            assertThat(aws.objects()).containsOnlyKeys(oldObject);
            assertThat(aws.objects().get(oldObject)).isEqualTo(old);
            assertThat(images.publicImage("GET", url).statusCode()).isEqualTo(200);

            aws.clearFaults();
            aws.stall("PUT", FakeAws.Stall.NO_ANSWER, FakeAws.ALWAYS);
            var unanswered = inTime(replace);
            assertError(unanswered, 503, "STORAGE_UNAVAILABLE");
            assertThat(aws.objects()).as("stored, never answered").containsKey(newObject);
            assertThat(json(api.send("GET", images.path(product), actor, null))).isEqualTo(list);
            assertThat(images.publicImage("GET", url).body()).isEqualTo(old);

            aws.clearFaults();
            var retried = inTime(replace);
            assertThat(retried.statusCode()).isEqualTo(201);
            assertThat(api.database().single("SELECT count(*) FROM product_images", Long.class)).isOne();
            assertThat(aws.objects()).containsOnlyKeys(newObject);

            String newUrl = (String) json(retried).get("url");
            aws.fail("GET", 403, "AccessDenied", FakeAws.ALWAYS);
            var forbidden = inTime(() -> get(api, newUrl));
            assertError(forbidden, 503, "STORAGE_UNAVAILABLE");
            assertThat(forbidden.headers().allValues("Cache-Control")).containsExactly("no-store");
            aws.clearFaults();
            aws.stall("GET", FakeAws.Stall.HALF_BODY, FakeAws.ALWAYS);
            var halfway = inTime(() -> get(api, newUrl));
            assertError(halfway, 503, "STORAGE_UNAVAILABLE");
            assertThat(halfway.headers().allValues("Cache-Control")).containsExactly("no-store");

            aws.clearFaults();
            aws.fail("DELETE", 503, "SlowDown", FakeAws.ALWAYS);
            int beforeRemoval = aws.requests().size();
            var removed = inTime(() -> api.send("DELETE", images.path(product) + "/" + replacement, actor, null));
            assertThat(removed.statusCode()).isEqualTo(204);
            // The object stays only because S3 refused the deletion, not because none was asked for.
            assertThat(aws.requests().subList(beforeRemoval, aws.requests().size()))
                    .anyMatch(request -> request.method().equals("DELETE") && request.path().equals(newObject));
            var removedAddress = get(api, newUrl);
            assertError(removedAddress, 404, "NOT_FOUND");
            assertThat(aws.objects()).containsOnlyKeys(newObject);

            var hidden = Stream.concat(secrets().stream(), Stream.of(FakeAws.DETAIL)).toList();
            for (var response : List.of(noCredentials, uploaded, refusedPut, unanswered, retried, forbidden, halfway,
                    removed, removedAddress)) {
                assertOmits(response, hidden);
                assertOmits(response, List.of("amazon"));
            }
            assertOmits("captured output", output.getAll(), hidden);
        }
    }

    @Test
    void theSettingDecidesWhereImagesLiveWithNoFallback() throws Exception {
        try (var aws = FakeAws.start(); var images = ProductImageTestApi.start()) {
            var api = images.catalog;
            var local = new HashMap<>(aws.settings());
            local.put("app.storage.provider", "local");
            api.application().restart(local);
            var actor = api.actor("ADMIN");
            String product = product(api, actor);
            UUID kept = UUID.randomUUID();
            UUID dropped = UUID.randomUUID();
            byte[] png = ProductImageTestApi.png(2, 2);
            var first = images.upload(actor, product, kept, png, "image/png", "synthetic.png", Map.of());
            assertThat(first.statusCode()).isEqualTo(201);
            var second = images.upload(actor, product, dropped, png, "image/png", "synthetic.png", Map.of());
            assertThat(second.statusCode()).isEqualTo(201);
            String url = (String) json(first).get("url");
            byte[] bytes = images.publicImage("GET", url).body();
            assertThat(images.publicImage("GET", (String) json(second).get("url")).statusCode()).isEqualTo(200);
            assertThat(api.send("DELETE", images.path(product) + "/" + dropped, actor, null).statusCode())
                    .isEqualTo(204);
            assertThat(aws.requests()).as("no S3 or metadata request with local").isEmpty();
            assertThat(api.application().bean(ObjectStorage.class)).isInstanceOf(LocalObjectStorage.class);
            Path file = images.object(product, kept, "png");
            assertThat(Files.readAllBytes(file)).isEqualTo(bytes);

            api.application().restart(Map.of("app.storage.provider", "s3"));
            assertThat(images.publicImage("GET", url).statusCode()).isEqualTo(404);
            String inS3 = object(api, product, kept);
            assertThat(aws.requests()).as("looked for in S3")
                    .anyMatch(request -> request.method().equals("GET") && request.path().equals(inS3));
            assertThat(Files.readAllBytes(file)).isEqualTo(bytes);

            api.application().restart(Map.of("app.storage.provider", "local"));
            var back = images.publicImage("GET", url);
            assertThat(back.statusCode()).isEqualTo(200);
            assertThat(back.body()).isEqualTo(bytes);
        }
    }

    /** Puts keys where the SDK's default credential chain would find them, and another region. */
    private static void plantOtherCredentials(FakeAws aws, Path directory) throws IOException {
        Path profile = Files.writeString(directory.resolve("credentials"), """
                [default]
                aws_access_key_id = t79-planted-profile-id
                aws_secret_access_key = t79-planted-profile-secret
                """);
        aws.property("aws.sharedCredentialsFile", profile.toString());
        aws.property("aws.accessKeyId", "t79-planted-key-id");
        aws.property("aws.secretAccessKey", "t79-planted-secret");
        aws.property("aws.sessionToken", "t79-planted-token");
        aws.property("aws.region", "zz-planted-1");
    }

    /** What no response and no log line may hold. */
    private static List<String> secrets() {
        return Stream.concat(Stream.of(FakeAws.BUCKET, "products/", FakeAws.ACCESS_KEY_ID, FakeAws.SECRET_ACCESS_KEY,
                FakeAws.SESSION_TOKEN, FakeAws.METADATA_TOKEN), PLANTED.stream()).toList();
    }

    private static String product(CatalogTestApi api, CatalogTestApi.Actor actor) throws Exception {
        var category = api.category(actor, "S3 " + UUID.randomUUID());
        return (String) api.medicine(actor, UUID.fromString((String) category.get("id"))).get("id");
    }

    /** Where the fake holds an image: bucket, then the namespace as key prefix. */
    private static String object(CatalogTestApi api, String product, UUID image) {
        String namespace = api.application().bean(StorageProperties.class).namespace();
        return "/" + FakeAws.BUCKET + "/" + namespace + "/products/" + product + "/" + image + ".png";
    }

    private static long rows(CatalogTestApi api, UUID image) throws SQLException {
        return api.database().single("SELECT count(*) FROM product_images WHERE id = ?", Long.class, image);
    }

    /** An anonymous GET whose answer is an error envelope. */
    private static HttpResponse<String> get(CatalogTestApi api, String url) throws Exception {
        return api.application().send("GET", url, Map.of(), null);
    }

    /** The answer, which must arrive within the 9 seconds the test plan allows any request. */
    private static <T> T inTime(Callable<T> request) throws Exception {
        long started = System.nanoTime();
        T answer = request.call();
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(9));
        return answer;
    }
}
