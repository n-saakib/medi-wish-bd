package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.csv;
import static bd.mediwish.catalog.CatalogExportIT.id;
import static bd.mediwish.catalog.CatalogExportIT.ids;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.CatalogExportIT.xlsx;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** T6 R-1…R-4 and R-6…R-8: data exposure, authorization, logs, route shadowing, snapshot reads and temp files. */
@Tag("integration")
@Tag("regression")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class CatalogExportRegressionIT {
    @Test
    void filesHoldOnlyTheCatalogColumnsAndNoCustomerCredentialOrOrderData() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var customer = api.actor("CUSTOMER");
            var contact = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> List.of(row.getString(1), row.getString(2)), customer.userId()).getFirst();
            CatalogExportIT.threeProducts(api, admin);
            List<String> secrets = List.of(customer.username(), contact.get(0), contact.get(1), customer.token(),
                    admin.token(), moderator.token(), admin.username(), moderator.username());
            for (var actor : List.of(admin, moderator)) {
                var csvFile = api.download(actor, EXPORT + "?format=csv");
                var xlsxFile = api.download(actor, EXPORT + "?format=xlsx");
                assertThat(csvFile.statusCode()).isEqualTo(200);
                assertThat(xlsxFile.statusCode()).isEqualTo(200);
                var csvRows = csv(csvFile.body());
                var xlsxRows = xlsx(xlsxFile.body());
                assertThat(csvRows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
                assertThat(xlsxRows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
                assertThat(xlsxRows).hasSize(4).allSatisfy(row -> assertThat(row).hasSize(15));
                String csvText = new String(csvFile.body(), StandardCharsets.UTF_8);
                String cellText = xlsxRows.toString();
                ApiAssertions.assertOmits("CSV export", csvText, secrets);
                ApiAssertions.assertOmits("XLSX export cells", cellText, secrets);
                // A guard only: no Order data exists yet in this release.
                List<String> words = List.of("password", "token", "order");
                ApiAssertions.assertOmits("CSV export", csvText.toLowerCase(Locale.ROOT), words);
                ApiAssertions.assertOmits("XLSX export cells", cellText.toLowerCase(Locale.ROOT), words);
            }
        }
    }

    @Test
    void everyRequestIsAuthorizedAgainstTheCurrentSessionAndRole() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var signedOut = api.actor("ADMIN");
            var demoted = api.actor("MODERATOR");
            String path = EXPORT + "?format=csv";

            var anonymous = api.send("GET", path, (String) null, null);
            assertError(anonymous, 401, "AUTHENTICATION_REQUIRED");
            assertThat(anonymous.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
            // Section 4.4 order: authentication, then role, then input validation.
            assertError(api.send("GET", EXPORT + "?format=pdf", (String) null, null), 401, "AUTHENTICATION_REQUIRED");
            for (String role : List.of("CUSTOMER", "DELIVERY_PERSON")) {
                var actor = api.actor(role);
                assertError(api.send("GET", path, actor, null), 403, "ACCESS_DENIED");
                assertError(api.send("GET", EXPORT + "?format=pdf", actor, null), 403, "ACCESS_DENIED");
            }

            // Positive controls: both tokens export before their session or role changes.
            assertThat(api.download(signedOut, path).statusCode()).isEqualTo(200);
            assertThat(api.download(demoted, path).statusCode()).isEqualTo(200);
            assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                    + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
            api.replaceRole(demoted, "CUSTOMER");

            var revoked = api.send("GET", path, signedOut, null);
            assertError(revoked, 401, "AUTHENTICATION_REQUIRED");
            assertThat(revoked.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
            var denied = api.send("GET", path, demoted, null);
            assertError(denied, 403, "ACCESS_DENIED");
            for (var refused : List.of(revoked, denied)) {
                assertThat(refused.headers().firstValue("Content-Disposition")).isEmpty();
                assertThat(refused.body()).doesNotContain("id,kind,name");
            }
            assertThat(api.download(admin, path).statusCode()).isEqualTo(200);
        }
    }

    @Test
    void aModeratorExportGrantsNoPriceChange() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            UUID category = id(api.category(admin, "Pricing guard category"));
            var product = api.price(admin, api.medicine(admin, category), "11.50", "12.00");

            var file = api.download(moderator, EXPORT + "?format=csv");
            assertThat(file.statusCode()).isEqualTo(200);
            assertThat(csv(file.body()).get(1).get(CatalogImportRules.PRICE)).isEqualTo("11.50");

            Map<String, Object> pricing = Map.of("sellingPrice", "1.00", "mrp", "2.00", "version",
                    product.get("version"));
            assertError(api.send("PUT", "/api/staff/products/" + product.get("id") + "/pricing", moderator, pricing),
                    403, "ACCESS_DENIED");
            assertError(api.send("PUT", "/api/staff/products/" + product.get("id"), moderator,
                    CatalogTestApi.catalogBody(product, Map.of("sellingPrice", "1.00"))), 400, "INVALID_REQUEST");
            assertThat(api.get(admin, product.get("id"))).isEqualTo(product);
        }
    }

    @Test
    void exportsLogNeitherTheSearchTheTokenNorProductNames(CapturedOutput output) throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            String marker = "secretmarker" + UUID.randomUUID().toString().substring(0, 8);
            UUID category = id(api.category(admin, "Log guard category"));
            var product = CatalogExportIT.named(api, admin, category, marker + " private tablet", false);
            var other = CatalogExportIT.named(api, admin, category, "Unmatched private syrup", false);
            for (String format : List.of("csv", "xlsx")) {
                var file = api.download(admin, EXPORT + "?format=" + format + "&q=" + marker);
                assertThat(file.statusCode()).isEqualTo(200);
                // Positive control: the searched Product really is in the file.
                assertThat(parse(format, file.body()).get(1).get(CatalogImportRules.NAME)).isEqualTo(product.get("name"));
            }
            assertError(api.send("GET", EXPORT + "?format=pdf&q=" + marker, admin, null), 400, "INVALID_REQUEST");
            // Positive control: capture sees the application's request logs, including both outcomes.
            assertThat(output.getAll()).contains("HTTP response status=200").contains("HTTP response status=400");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(marker, admin.token(),
                    (String) product.get("name"), (String) other.get("name")));
        }
    }

    @Test
    void theExportRouteDoesNotShadowTheStaffListOrDetailRoutes() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Route category"));
            var product = api.price(admin, api.medicine(admin, category), "11.50", null);

            var list = json(api.send("GET", "/api/staff/products", admin, null));
            assertThat(list).containsEntry("totalItems", 1);
            assertThat((List<?>) list.get("items")).singleElement().satisfies(item ->
                    assertThat(item).isInstanceOfSatisfying(Map.class, row -> assertThat(row)
                            .containsEntry("id", product.get("id")).containsEntry("sellingPrice", "11.50")));
            assertThat(api.get(admin, product.get("id"))).isEqualTo(product);
            assertError(api.send("GET", "/api/staff/products/not-a-uuid", admin, null), 400, "INVALID_REQUEST");
            assertError(api.send("GET", EXPORT, admin, null), 400, "INVALID_REQUEST");
            assertThat(api.download(admin, EXPORT + "?format=csv").headers().firstValue("Content-Disposition"))
                    .isPresent();
        }
    }

    @Test
    void anExportDuringConcurrentRenamesIsOneConsistentSnapshot() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var editor = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Snapshot category"));
            CatalogExportIT.insertProducts(api, category, 1_201);
            // The first names move to the end of the order: a non-snapshot paged read would skip or repeat rows.
            List<String> moving = api.database().query(
                    "SELECT id FROM products ORDER BY lower(name), id LIMIT 200", row -> row.getString(1));
            var stop = new AtomicBoolean();
            var renamed = new AtomicInteger();
            var renamer = CompletableFuture.runAsync(() -> {
                try {
                    for (String id : moving) {
                        if (stop.get()) return;
                        api.edit(editor, api.get(editor, id), Map.of("name", "Zz renamed " + id));
                        renamed.incrementAndGet();
                    }
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            int exports = 0;
            int overlapping = 0;
            try {
                while (renamed.get() == 0 && !renamer.isDone()) Thread.onSpinWait();
                while (overlapping < 3 && exports < 200 && !renamer.isDone()) {
                    String format = exports % 2 == 0 ? "csv" : "xlsx";
                    int before = renamed.get();
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                    if (renamed.get() != before) overlapping++;
                    assertThat(ids(rows)).as("export %d", exports).hasSize(1_201).doesNotHaveDuplicates();
                    exports++;
                }
            } finally {
                stop.set(true);
                renamer.get(60, TimeUnit.SECONDS);
            }
            System.out.printf("Catalog export snapshot: %d of %d exports overlapped committed renames (%d renames)%n",
                    overlapping, exports, renamed.get());
            assertThat(overlapping).isGreaterThanOrEqualTo(3);
        }
    }

    @Test
    void exportsLeaveNoTemporaryFiles() throws Exception {
        Instant started = Instant.now();
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            CatalogExportIT.threeProducts(api, admin);
            for (int i = 0; i < 10; i++) {
                var file = api.download(admin, EXPORT + "?format=" + (i % 2 == 0 ? "csv" : "xlsx"));
                assertThat(file.statusCode()).isEqualTo(200);
            }
            // The controller deletes in finally right after copying; allow that last step a bounded moment.
            Instant deadline = Instant.now().plus(Duration.ofSeconds(5));
            List<Path> left = exportFilesSince(started);
            while (!left.isEmpty() && Instant.now().isBefore(deadline)) {
                Thread.sleep(50);
                left = exportFilesSince(started);
            }
            assertThat(left).isEmpty();
        }
    }

    private static List<Path> exportFilesSince(Instant started) throws IOException {
        List<Path> found = new ArrayList<>();
        try (var files = Files.newDirectoryStream(Path.of(System.getProperty("java.io.tmpdir")),
                "medi-wish-catalog-*")) {
            for (Path file : files) {
                try {
                    var attributes = Files.readAttributes(file, BasicFileAttributes.class);
                    if (!attributes.creationTime().toInstant().isBefore(started)) found.add(file);
                } catch (IOException deleted) {
                    // Deleted between listing and reading: not left behind.
                }
            }
        }
        return found;
    }
}
