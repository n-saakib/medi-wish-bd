package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import de.siegmar.fastcsv.writer.CsvWriter;
import de.siegmar.fastcsv.writer.LineDelimiter;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.IOException;
import java.io.StringWriter;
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

import static bd.mediwish.catalog.CatalogExportIT.DERIVED;
import static bd.mediwish.catalog.CatalogExportIT.DERIVED_HEADERS;
import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.HEADER_NAMES;
import static bd.mediwish.catalog.CatalogExportIT.csv;
import static bd.mediwish.catalog.CatalogExportIT.derivedOf;
import static bd.mediwish.catalog.CatalogExportIT.id;
import static bd.mediwish.catalog.CatalogExportIT.ids;
import static bd.mediwish.catalog.CatalogExportIT.parse;
import static bd.mediwish.catalog.CatalogExportIT.storedRow;
import static bd.mediwish.catalog.CatalogExportIT.xlsx;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * T6 R-1…R-4 and R-6…R-8: data exposure, authorization, logs, route shadowing, snapshot reads and temp files; with
 * Ticket 22.01 R-D1…R-D6 for the derived price and Discount columns.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class CatalogExportRegressionIT {
    /** R-1, updated as Ticket 22.01 R-D2: exactly the 20 contract headers, and still no private data. */
    @Test
    void filesHoldOnlyTheCatalogColumnsAndNoCustomerCredentialOrOrderData() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var customer = api.actor("CUSTOMER");
            var contact = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> List.of(row.getString(1), row.getString(2)), customer.userId()).getFirst();
            var products = CatalogExportIT.threeProducts(api, admin);
            // The Admin's username is on the Discount (updatedByUsername), so derived columns must not carry it.
            CatalogExportDerivedIT.discount(api, admin, "PRODUCT", id(products.getFirst()), "PERCENTAGE", "10", TODAY);
            List<String> secrets = List.of(customer.username(), contact.get(0), contact.get(1), customer.token(),
                    admin.token(), moderator.token(), admin.username(), moderator.username());
            for (var actor : List.of(admin, moderator)) {
                var csvFile = api.download(actor, EXPORT + "?format=csv");
                var xlsxFile = api.download(actor, EXPORT + "?format=xlsx");
                assertThat(csvFile.statusCode()).isEqualTo(200);
                assertThat(xlsxFile.statusCode()).isEqualTo(200);
                var csvRows = csv(csvFile.body());
                var xlsxRows = xlsx(xlsxFile.body());
                assertThat(csvRows.getFirst()).isEqualTo(HEADER_NAMES);
                assertThat(xlsxRows.getFirst()).isEqualTo(HEADER_NAMES);
                assertThat(csvRows).hasSize(4).allSatisfy(row -> assertThat(row).hasSize(20));
                assertThat(xlsxRows).hasSize(4).allSatisfy(row -> assertThat(row).hasSize(20));
                // Positive control: the Discount really reaches the file.
                assertThat(csvRows).anySatisfy(row -> assertThat(row.subList(DERIVED, 20))
                        .containsExactly("10.35", "PRODUCT", "PERCENTAGE", "10", "1.15"));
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

    /** R-2, rerun unchanged on the 20-column build as Ticket 22.01 R-D3. */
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

    /**
     * R-D1: the CSV is byte for byte the Ticket 22 file (BOM, RFC 4180 quoting, CRLF, formula guard on the text
     * columns) with the five derived cells appended to each record; in XLSX the 15 stored cells are the stored values.
     */
    @Test
    void theStoredColumnsAreByteIdenticalToTheTicket22FileWithDerivedCellsAppended() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var products = CatalogExportIT.threeProducts(api, admin);
            UUID guardedCategory = id(api.category(admin, "'Quoted category " + UUID.randomUUID()));
            var guarded = CatalogTestApi.draft("MEDICINE", guardedCategory);
            guarded.put("name", "'Quoted নাপা");
            guarded.put("brandName", "＝Wide brand");
            guarded.put("manufacturer", "-Minus, \"quoted\" maker");
            guarded.put("description", "＠ home, line one\r\nline two");
            api.price(admin, api.createProduct(admin, guarded), "25.00", "30.00");
            CatalogExportDerivedIT.discount(api, admin, "PRODUCT", id(products.getFirst()), "PERCENTAGE", "10", TODAY);
            CatalogExportDerivedIT.discount(api, admin, "CATEGORY", guardedCategory, "FLAT", "2.00", TODAY);
            List<String> order = api.database().query("SELECT id::text FROM products ORDER BY lower(name), id",
                    row -> row.getString(1));
            assertThat(order).hasSize(4);

            var expected = new StringBuilder("﻿").append(csvLine(HEADER_NAMES.subList(0, DERIVED))).append(',')
                    .append(String.join(",", DERIVED_HEADERS)).append("\r\n");
            List<List<String>> stored = new ArrayList<>();
            int discounted = 0;
            for (String productId : order) {
                var view = api.get(admin, productId);
                stored.add(storedRow(view));
                var derived = derivedOf(view);
                if (!derived.get(1).isEmpty()) discounted++;
                List<String> ticket22 = new ArrayList<>(storedRow(view));
                for (int column = 3; column <= 10; column++) ticket22.set(column, guard(ticket22.get(column)));
                expected.append(csvLine(ticket22)).append(',').append(String.join(",", derived)).append("\r\n");
            }
            // Positive control: both Discounts apply, so the derived suffix is not empty everywhere.
            assertThat(discounted).isEqualTo(2);
            byte[] file = api.download(admin, EXPORT + "?format=csv").body();
            assertThat(new String(file, StandardCharsets.UTF_8)).isEqualTo(expected.toString());
            assertThat(file).isEqualTo(expected.toString().getBytes(StandardCharsets.UTF_8));

            var xlsxRows = xlsx(api.download(admin, EXPORT + "?format=xlsx").body());
            assertThat(xlsxRows.subList(1, xlsxRows.size()).stream().map(row -> row.subList(0, DERIVED)).toList())
                    .isEqualTo(stored);
        }
    }

    /**
     * R-D4 (AC3, AC4): a Moderator exports, edits the derived cells and imports the file; prices, the Product and
     * every Discount stay as they were, and {@code PUT …/pricing} is still 403.
     */
    @Test
    void aModeratorReimportOfEditedDerivedCellsChangesNoPriceOrDiscount() throws Exception {
        try (var imports = CatalogImportDerivedIT.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            UUID category = id(api.category(admin, "Moderator derived category " + UUID.randomUUID()));
            var product = CatalogExportDerivedIT.priced(api, admin, category, "Moderator derived product", "100.00");
            CatalogExportDerivedIT.discount(api, admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY);
            product = api.get(admin, product.get("id"));
            var discounted = List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00");
            var before = CatalogImportDerivedIT.state(api);

            var rows = csv(api.download(moderator, EXPORT + "?format=csv").body());
            assertThat(rows.get(1).subList(DERIVED, 20)).isEqualTo(discounted);
            byte[] file = CatalogImportDerivedIT.csvFile(CatalogImportDerivedIT.edit(rows, (String) product.get("id"),
                    List.of("1.00", "CATEGORY", "FLAT", "99.00", "99.00")));
            var expected = StaffCatalogImportIT.expected(false, 1, 0, 0, 1, 0, 1);
            assertThat(report(imports.preview(moderator, "edited.csv", file))).isEqualTo(expected);
            expected.put("applied", true);
            assertThat(report(imports.apply(moderator, UUID.randomUUID(), "edited.csv", file))).isEqualTo(expected);

            assertError(api.send("PUT", "/api/staff/products/" + product.get("id") + "/pricing", moderator,
                    Map.of("sellingPrice", "1.00", "mrp", "2.00", "version", product.get("version"))), 403,
                    "ACCESS_DENIED");
            assertThat(api.get(admin, product.get("id"))).isEqualTo(product);
            assertThat(CatalogImportDerivedIT.state(api)).isEqualTo(before);
            assertThat(derivedOf(api.get(moderator, product.get("id")))).isEqualTo(discounted);
        }
    }

    /**
     * R-D5: exports running while another session creates and ends a Category Discount in a loop. Every file prices
     * all of its batches from one snapshot: the Category is all discounted or all undiscounted, never mixed.
     */
    @Test
    void anExportDuringConcurrentDiscountCommitsPricesEveryBatchFromOneSnapshot() throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            var pricing = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Discount snapshot category"));
            CatalogExportIT.insertPricedProducts(api, category, 1_201, "'Bulk product ' || lpad(n::text, 5, '0')",
                    "10.00");
            var withDiscount = List.of("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00");
            var withoutDiscount = List.of("10.00", "", "", "", "");
            var stop = new AtomicBoolean();
            var commits = new AtomicInteger();
            var discounter = CompletableFuture.runAsync(() -> {
                try {
                    while (!stop.get()) {
                        var created = CatalogExportDerivedIT.discount(api, pricing, "CATEGORY", category,
                                "PERCENTAGE", "10", TODAY);
                        commits.incrementAndGet();
                        DiscountTestApi.successful(api.send("POST", "/api/staff/discounts/" + created.get("id")
                                + "/end", pricing, Map.of("version", created.get("version"))), 200);
                        commits.incrementAndGet();
                    }
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            int exports = 0;
            int overlapping = 0;
            int discountedFiles = 0;
            try {
                while (commits.get() == 0 && !discounter.isDone()) Thread.onSpinWait();
                while (overlapping < 3 && exports < 200 && !discounter.isDone()) {
                    String format = exports % 2 == 0 ? "csv" : "xlsx";
                    int before = commits.get();
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                    if (commits.get() != before) overlapping++;
                    assertThat(ids(rows)).as("export %d", exports).hasSize(1_201).doesNotHaveDuplicates();
                    var derived = rows.subList(1, rows.size()).stream().map(row -> row.subList(DERIVED, 20))
                            .distinct().toList();
                    assertThat(derived).as("export %d", exports).singleElement().isIn(withDiscount, withoutDiscount);
                    if (derived.getFirst().equals(withDiscount)) discountedFiles++;
                    exports++;
                }
            } finally {
                stop.set(true);
                discounter.get(60, TimeUnit.SECONDS);
            }
            System.out.printf("Catalog export Discount snapshot: %d of %d exports overlapped committed Discount "
                    + "changes (%d commits, %d discounted files)%n", overlapping, exports, commits.get(),
                    discountedFiles);
            assertThat(overlapping).isGreaterThanOrEqualTo(3);
        }
    }

    /** R-D6: an export with Discounts logs no Product name, Discount value, derived price or token. */
    @Test
    void exportsWithDiscountsLogNoProductNameDiscountValueOrToken(CapturedOutput output) throws Exception {
        try (var api = CatalogExportIT.start()) {
            var admin = api.actor("ADMIN");
            String marker = "derivedmarker" + UUID.randomUUID().toString().substring(0, 8);
            UUID category = id(api.category(admin, "Derived log category"));
            var product = CatalogExportDerivedIT.priced(api, admin, category, marker + " private tablet", "9876.54");
            CatalogExportDerivedIT.discount(api, admin, "PRODUCT", id(product), "FLAT", "4321.87", TODAY);
            for (String format : List.of("csv", "xlsx")) {
                var file = api.download(admin, EXPORT + "?format=" + format + "&q=" + marker);
                assertThat(file.statusCode()).isEqualTo(200);
                // Positive control: the Product and its Discount really are in the file.
                var row = parse(format, file.body()).get(1);
                assertThat(row.get(CatalogImportRules.NAME)).isEqualTo(product.get("name"));
                assertThat(row.subList(DERIVED, 20)).containsExactly("5554.67", "PRODUCT", "FLAT", "4321.87", "4321.87");
            }
            assertThat(output.getAll()).contains("HTTP response status=200");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(marker, admin.token(),
                    (String) product.get("name"), "4321.87", "5554.67"));
        }
    }

    /** One CSV record without its line break, quoted as RFC 4180 requires (the Ticket 22 CSV writer). */
    private static String csvLine(List<String> cells) throws IOException {
        var text = new StringWriter();
        try (var writer = CsvWriter.builder().lineDelimiter(LineDelimiter.CRLF).build(text)) {
            writer.writeRecord(cells);
        }
        String line = text.toString();
        assertThat(line).endsWith("\r\n");
        return line.substring(0, line.length() - 2);
    }

    /** The Ticket 22 formula guard, from its contract: one {@code '} before a value a spreadsheet could evaluate. */
    private static String guard(String value) {
        return !value.isEmpty() && "=+-@\t\r\n＝＋－＠'".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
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
