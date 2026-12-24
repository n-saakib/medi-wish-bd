package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.CsvRecord;
import de.siegmar.fastcsv.writer.CsvWriter;
import de.siegmar.fastcsv.writer.LineDelimiter;
import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.env.Environment;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.StringWriter;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The export route on the real application and PostgreSQL, files parsed back with real readers (T5 IT-1 to IT-9,
 * Ticket 22.01 IT-D1 to IT-D6 and R-D1 to R-D6, T6 R-1, R-4, R-7, R-8, T7 Q-1). Expected cells are hard-coded
 * (TESTING.md) and compared with the staff list, which is the acceptance oracle. Callers and roles of the route are
 * rows of {@code RouteAccessIT}.
 */
@Tag("integration")
@Tag("contract")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class CatalogExportIT {
    static final String EXPORT = "/api/staff/products/export";
    static final String XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    /** The five Ticket 22.01 derived headers, hard-coded from the contract (P1), not read from production code. */
    static final List<String> DERIVED_HEADERS = List.of("derived.effectivePrice", "derived.discountTargetType",
            "derived.discountKind", "derived.discountValue", "derived.discountSaving");
    /** The exchange schema as the contract states it: the 15 stored columns, then the five derived ones. */
    static final List<String> HEADER_NAMES = Stream.concat(Stream.of("id", "version", "kind", "name",
            "brandName", "genericName", "dosageForm", "manufacturer", "category", "saleUnit", "description",
            "requireValidation", "active", "sellingPrice", "mrp"), DERIVED_HEADERS.stream()).toList();
    /** Zero-based index of the first derived column; columns before it are the stored ones. */
    static final int DERIVED = 15;
    static final List<String> NO_DERIVED = List.of("", "", "", "", "");
    static final List<String> F4_KEYS = List.of("a", "b", "c", "d", "e", "f", "g");
    /**
     * Fixture F4's derived cells (browser test plan section 3.3), independent of production code: A's Product 10 %
     * beats Category P's flat 5.00; C is unpriced; D has no Discount; E's 12.50 × 13 % = 1.625 rounds HALF_UP to
     * 1.63; the inactive F still gets P's Discount; G's 4.00 is below the flat 5.00, so that Discount is skipped.
     */
    static final Map<String, List<String>> F4_EXPECTED = Map.of(
            "a", List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00"),
            "b", List.of("45.00", "CATEGORY", "FLAT", "5.00", "5.00"),
            "c", NO_DERIVED,
            "d", List.of("80.00", "", "", "", ""),
            "e", List.of("10.87", "PRODUCT", "PERCENTAGE", "13", "1.63"),
            "f", List.of("25.00", "CATEGORY", "FLAT", "5.00", "5.00"),
            "g", List.of("4.00", "", "", "", ""));

    /**
     * One catalog, downloaded in both formats by both staff roles: the contract headers, BOM, sheet and name; stored
     * columns as the staff detail shows them (a discounted Product keeps its selling price); hard-coded derived cells
     * (IT-D1, IT-D2, IT-9); the formula guard (IT-3); and no customer, credential or Order data (R-1, R-D2). The CSV
     * is byte for byte the Ticket 22 file with the five derived cells appended to each record (R-D1).
     */
    @Test
    @Tag("sanity")
    void bothFormatsAndBothRolesHoldTheContractColumnsAndDerivedCellsAndNothingElse() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var customer = api.actor("CUSTOMER");
            var contact = api.database().query("SELECT mobile, email FROM users WHERE id = ?",
                    row -> List.of(row.getString(1), row.getString(2)), customer.userId()).getFirst();
            var f4 = f4(api, admin);
            Map<String, List<String>> derived = new LinkedHashMap<>();
            for (String key : F4_KEYS) derived.put(f4.id(key), F4_EXPECTED.get(key));
            derived.putAll(greatestDiscounts(api, admin));

            UUID mrpCategory = id(api.category(admin, "Discount export category"));
            var priced = active(api, admin, api.price(admin, api.medicine(admin, mrpCategory), "11.50", "12.00"));
            discount(api, admin, "PRODUCT", id(priced), "PERCENTAGE", "10", TODAY);
            derived.put((String) priced.get("id"), List.of("10.35", "PRODUCT", "PERCENTAGE", "10", "1.15"));

            UUID escaping = id(api.category(admin, "=Escaping category"));
            var draft = CatalogTestApi.draft("EQUIPMENT", escaping);
            String description = "'He said \"x\", then\r\nleft";
            draft.put("name", "=1+1");
            draft.put("brandName", "+A");
            draft.put("manufacturer", "@B");
            draft.put("saleUnit", "-C");
            draft.put("description", description);
            var formula = api.createProduct(admin, draft);
            assertThat(formula).containsEntry("description", description);
            derived.put((String) formula.get("id"), NO_DERIVED);

            UUID quoted = id(api.category(admin, "'Quoted category " + UUID.randomUUID()));
            var guardedDraft = CatalogTestApi.draft("MEDICINE", quoted);
            guardedDraft.put("name", "'Quoted নাপা");
            guardedDraft.put("brandName", "＝Wide brand");
            guardedDraft.put("manufacturer", "-Minus, \"quoted\" maker");
            guardedDraft.put("description", "＠ home, line one\r\nline two");
            var guarded = api.price(admin, api.createProduct(admin, guardedDraft), "25.00", "30.00");
            discount(api, admin, "CATEGORY", quoted, "FLAT", "2.00", TODAY);
            derived.put((String) guarded.get("id"), List.of("23.00", "CATEGORY", "FLAT", "2.00", "2.00"));

            UUID twins = id(api.category(admin, "Twin category"));
            // Names equal ignoring case: lower(name) ties, so the id tie-breaker decides, whatever the collation.
            var twinIds = new ArrayList<String>();
            for (String name : List.of("Delta twin", "delta twin")) {
                twinIds.add((String) named(api, admin, twins, name, false).get("id"));
            }
            Collections.sort(twinIds);
            twinIds.forEach(twin -> derived.put(twin, NO_DERIVED));
            assertThat(derived).hasSize(17);

            // Positive control, and V1: each role's own staff list shows these values.
            var listed = byId(listItems(api, admin, ""));
            var moderatorList = byId(listItems(api, moderator, ""));
            assertThat(listed.keySet()).isEqualTo(derived.keySet());
            derived.forEach((product, cells) -> {
                assertThat(derivedOf(listed.get(product))).as("list %s", product).isEqualTo(cells);
                assertThat(derivedOf(moderatorList.get(product))).as("Moderator list %s", product).isEqualTo(cells);
            });

            // Created out of name order; the file follows lower(name), proving the route is not GET /{id}.
            List<String> order = api.database().query("SELECT id::text FROM products ORDER BY lower(name), id",
                    row -> row.getString(1));
            assertThat(order.indexOf(twinIds.get(1))).isEqualTo(order.indexOf(twinIds.get(0)) + 1);
            var expectedCsv = new StringBuilder("\uFEFF").append(csvLine(HEADER_NAMES.subList(0, DERIVED)))
                    .append(',').append(String.join(",", DERIVED_HEADERS)).append("\r\n");
            List<List<String>> expectedRows = new ArrayList<>();
            expectedRows.add(HEADER_NAMES);
            for (String product : order) {
                var stored = storedRow(api.get(admin, product));
                List<String> guardedCells = new ArrayList<>(stored);
                for (int column = 3; column <= 10; column++) guardedCells.set(column, guard(stored.get(column)));
                expectedCsv.append(csvLine(guardedCells)).append(',')
                        .append(String.join(",", derived.get(product))).append("\r\n");
                expectedRows.add(Stream.concat(stored.stream(), derived.get(product).stream()).toList());
            }
            List<String> secrets = List.of(customer.username(), contact.get(0), contact.get(1), customer.token(),
                    admin.token(), moderator.token(), admin.username(), moderator.username());
            // A guard only: no Order data exists yet in this release.
            List<String> words = List.of("password", "token", "order");

            var softly = new SoftAssertions();
            for (var actor : List.of(admin, moderator)) {
                var csvFile = api.download(actor, EXPORT + "?format=csv");
                var xlsxFile = api.download(actor, EXPORT + "?format=xlsx");
                assertFile(csvFile, "csv");
                assertFile(xlsxFile, "xlsx");
                String role = actor.role();
                softly.assertThat(Arrays.copyOf(csvFile.body(), 3)).as("%s BOM", role)
                        .containsExactly(0xEF, 0xBB, 0xBF);
                softly.assertThat(new String(csvFile.body(), StandardCharsets.UTF_8)).as("%s CSV text", role)
                        .isEqualTo(expectedCsv.toString());
                softly.assertThat(csvFile.body()).as("%s CSV bytes", role)
                        .isEqualTo(expectedCsv.toString().getBytes(StandardCharsets.UTF_8));
                try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(xlsxFile.body()))) {
                    softly.assertThat(workbook.getFirstSheet().getName()).as("%s sheet", role).isEqualTo("Products");
                }
                assertStringCells(xlsxFile.body());
                var csvRows = csv(csvFile.body());
                var xlsxRows = xlsx(xlsxFile.body());
                softly.assertThat(csvRows.getFirst()).as("%s CSV headers", role)
                        .isEqualTo(CatalogExportRows.HEADERS).isEqualTo(HEADER_NAMES).hasSize(20);
                softly.assertThat(csvRows).as("%s CSV widths", role)
                        .allSatisfy(row -> assertThat(row).hasSize(20));
                softly.assertThat(xlsxRows).as("%s XLSX rows", role).containsExactlyElementsOf(expectedRows);

                var csvById = rowsById(csvRows);
                var xlsxById = rowsById(xlsxRows);
                var csvFormula = csvById.get((String) formula.get("id"));
                var xlsxFormula = xlsxById.get((String) formula.get("id"));
                softly.assertThat(List.of(csvFormula.get(CatalogImportRules.NAME),
                                csvFormula.get(CatalogImportRules.BRAND),
                                csvFormula.get(CatalogImportRules.MANUFACTURER),
                                csvFormula.get(CatalogImportRules.CATEGORY),
                                csvFormula.get(CatalogImportRules.SALE_UNIT),
                                csvFormula.get(CatalogImportRules.DESCRIPTION)))
                        .as("%s formula guard in CSV", role).containsExactly("'=1+1", "'+A", "'@B",
                                "'=Escaping category", "'-C", "'" + description);
                softly.assertThat(List.of(xlsxFormula.get(CatalogImportRules.NAME),
                                xlsxFormula.get(CatalogImportRules.CATEGORY),
                                xlsxFormula.get(CatalogImportRules.DESCRIPTION)))
                        .as("%s raw text in XLSX", role)
                        .containsExactly("=1+1", "=Escaping category", description);
                for (var rows : List.of(csvById, xlsxById)) {
                    var mrpRow = rows.get((String) priced.get("id"));
                    softly.assertThat(List.of(mrpRow.get(CatalogImportRules.PRICE),
                                    mrpRow.get(CatalogImportRules.MRP)))
                            .as("%s stored price of a discounted Product", role).containsExactly("11.50", "12.00");
                    softly.assertThat(rows.get(f4.id("a")).get(CatalogImportRules.PRICE))
                            .as("%s stored price of F4 A", role).isEqualTo("100.00");
                }

                String csvText = new String(csvFile.body(), StandardCharsets.UTF_8);
                String cellText = xlsxRows.toString();
                softly.assertThatCode(() -> {
                    ApiAssertions.assertOmits("CSV export", csvText, secrets);
                    ApiAssertions.assertOmits("XLSX export cells", cellText, secrets);
                    ApiAssertions.assertOmits("CSV export", csvText.toLowerCase(Locale.ROOT), words);
                    ApiAssertions.assertOmits("XLSX export cells", cellText.toLowerCase(Locale.ROOT), words);
                }).as("%s private data", role).doesNotThrowAnyException();
            }
            softly.assertAll();
        }
    }

    /**
     * IT-4, IT-5, IT-D4: every filter exports the ids the staff list returns, in list order, and never changes a row's
     * derived cells; a filter that matches nothing gives only the header.
     */
    @Test
    void everyFilterExportsExactlyTheIdsTheStaffListReturns() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            UUID first = id(api.category(admin, "Filter category one"));
            UUID second = id(api.category(admin, "Filter category two"));
            var literal = api.price(admin, named(api, admin, first, "Pack 100%_ strength", true), "40.00", null);
            var unpriced = named(api, admin, first, "Pack 100 any strength", false);
            var reviewed = active(api, admin,
                    api.price(admin, named(api, admin, first, "Active reviewed", true), "10.00", null));
            var inactive = api.price(admin, named(api, admin, second, "Inactive priced", false), "20.00", null);
            var plain = active(api, admin,
                    api.price(admin, named(api, admin, second, "Active plain", false), "30.00", null));
            var needsPrice = named(api, admin, second, "Needs price reviewed", true);
            discount(api, admin, "CATEGORY", first, "PERCENTAGE", "10", TODAY);
            discount(api, admin, "CATEGORY", second, "PERCENTAGE", "10", TODAY);
            Map<Object, List<String>> derived = Map.of(
                    literal.get("id"), List.of("36.00", "CATEGORY", "PERCENTAGE", "10", "4.00"),
                    unpriced.get("id"), NO_DERIVED,
                    reviewed.get("id"), List.of("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00"),
                    inactive.get("id"), List.of("18.00", "CATEGORY", "PERCENTAGE", "10", "2.00"),
                    plain.get("id"), List.of("27.00", "CATEGORY", "PERCENTAGE", "10", "3.00"),
                    needsPrice.get("id"), NO_DERIVED);

            String literalQuery = "q=" + URLEncoder.encode("100%_", StandardCharsets.UTF_8);
            assertThat(listIds(api, admin, literalQuery)).containsExactly((String) literal.get("id"));
            var all = listIds(api, admin, "");
            assertThat(all).hasSize(6);
            assertThat(listIds(api, admin, "reviewRequired=false")).isEqualTo(all);
            for (String format : List.of("csv", "xlsx")) {
                var unfiltered = rowsById(parse(format, api.download(admin, EXPORT + "?format=" + format).body()));
                for (var entry : derived.entrySet()) {
                    assertThat(unfiltered.get((String) entry.getKey()).subList(DERIVED, 20))
                            .as("%s %s", format, entry.getKey()).isEqualTo(entry.getValue());
                }
                for (String filter : List.of(literalQuery, "categoryId=" + first, "categoryId=" + second,
                        "status=ACTIVE", "status=INACTIVE", "status=NEEDS_PRICE", "reviewRequired=true",
                        "reviewRequired=false", "page=1&size=1",
                        "categoryId=" + first + "&status=ACTIVE&reviewRequired=true",
                        "q=pack&categoryId=" + first + "&status=NEEDS_PRICE")) {
                    // page and size are not export parameters: that export still holds every Product.
                    var listed = filter.startsWith("page=") ? all : listIds(api, admin, filter);
                    assertThat(listed).as(filter).isNotEmpty();
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format + "&" + filter).body());
                    assertThat(rows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
                    assertThat(ids(rows)).as(format + " " + filter).containsExactlyElementsOf(listed);
                    for (var row : rows.subList(1, rows.size())) {
                        assertThat(row).as(format + " " + filter).isEqualTo(unfiltered.get(row.getFirst()));
                    }
                    if (!filter.endsWith("status=NEEDS_PRICE")) {
                        // Positive control: the filtered file holds a discounted Product.
                        assertThat(rows).as(format + " " + filter).anySatisfy(row ->
                                assertThat(row.get(DERIVED + 1)).isEqualTo("CATEGORY"));
                    }
                }
                var none = api.download(admin, EXPORT + "?format=" + format + "&q=no-such-product");
                assertFile(none, format);
                assertThat(parse(format, none.body())).containsExactly(CatalogExportRows.HEADERS);
            }
        }
    }

    /**
     * IT-D3, E2: a Discount starting tomorrow is absent today and present after the business date moves, and the file
     * name moves with it. One export reads the date once: when the calendar changes after the export's first read,
     * the prices and the file name both keep that first date.
     */
    @Test
    void derivedValuesAndTheFileNameFollowOneBusinessDate() throws Exception {
        try (var api = start()) {
            var calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Business date category " + UUID.randomUUID()));
            var product = priced(api, admin, category, "Business date product", "40.00");
            LocalDate tomorrow = TODAY.plusDays(1);
            discount(api, admin, "PRODUCT", id(product), "PERCENTAGE", "25", tomorrow);
            String productId = (String) product.get("id");
            var undiscounted = List.of("40.00", "", "", "", "");
            var discounted = List.of("30.00", "PRODUCT", "PERCENTAGE", "25", "10.00");

            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format);
                assertThat(fileName(response)).isEqualTo("medi-wish-catalog-20200115." + format);
                assertThat(rowsById(parse(format, response.body())).get(productId).subList(DERIVED, 20))
                        .as(format).isEqualTo(undiscounted);
            }
            assertThat(derivedOf(api.get(admin, productId))).isEqualTo(undiscounted);

            // Midnight in Dhaka during the export: its first read is today and every later read is tomorrow.
            calendar.advanceAfterFirstRead(TODAY, tomorrow);
            var crossing = api.download(admin, EXPORT + "?format=csv");
            assertThat(fileName(crossing)).isEqualTo("medi-wish-catalog-20200115.csv");
            assertThat(rowsById(parse("csv", crossing.body())).get(productId).subList(DERIVED, 20))
                    .isEqualTo(undiscounted);

            calendar.set(tomorrow);
            for (String format : List.of("csv", "xlsx")) {
                var response = api.download(admin, EXPORT + "?format=" + format);
                assertThat(fileName(response)).isEqualTo("medi-wish-catalog-20200116." + format);
                assertThat(rowsById(parse(format, response.body())).get(productId).subList(DERIVED, 20))
                        .as(format).isEqualTo(discounted);
            }
            assertThat(derivedOf(api.get(admin, productId))).isEqualTo(discounted);
        }
    }

    /**
     * IT-6, IT-D5, Q-1, E8: 1,201 priced Products with about 300 per name, so ties span the 500-row batch boundaries;
     * a 10 % Category Discount on 601 rows and Product flat Discounts on the rows either side of both boundaries.
     * Every row appears once, in order, with its own derived cells; a batch costs at most three statements.
     */
    @Test
    void moreThanTwoBatchesExportEveryProductOnceInOrderAtAFixedCostPerBatch() throws Exception {
        try (var api = start()) {
            // Positive control: the export runs under the production socket timeout of application.yaml.
            assertThat(api.application().bean(Environment.class).getRequiredProperty("spring.datasource.url"))
                    .containsPattern("[?&]socketTimeout=3(&|$)");
            var admin = api.actor("ADMIN");
            UUID fiveHundred = id(api.category(admin, "Five hundred category"));
            UUID rest = id(api.category(admin, "Discounted remainder category"));
            UUID plain = id(api.category(admin, "Plain bulk category"));
            api.database().update("""
                    INSERT INTO products (id, kind, name, sale_unit, description, category_id, selling_price, active,
                        require_validation, version, created_at, updated_at)
                    SELECT gen_random_uuid(), 'EQUIPMENT', 'Bulk product ' || lpad((n %% 4)::text, 5, '0'), '1 piece',
                        'Synthetic bulk description ' || n,
                        CASE WHEN n <= 500 THEN '%s'::uuid WHEN n <= 601 THEN '%s'::uuid ELSE '%s'::uuid END,
                        CASE WHEN n <= 601 THEN 10.00 ELSE 20.00 END, false, false, 0, now(), now()
                    FROM generate_series(1, 1201) n
                    """.formatted(fiveHundred, rest, plain));
            discount(api, admin, "CATEGORY", fiveHundred, "PERCENTAGE", "10", TODAY);
            discount(api, admin, "CATEGORY", rest, "PERCENTAGE", "10", TODAY);
            List<List<String>> order = api.database().query(
                    "SELECT id::text, category_id::text FROM products ORDER BY lower(name), id",
                    row -> List.of(row.getString(1), row.getString(2)));
            assertThat(order).hasSize(1_201);
            Set<String> boundary = new HashSet<>();
            for (int position : List.of(499, 500, 999, 1_000)) {
                String productId = order.get(position).getFirst();
                boundary.add(productId);
                discount(api, admin, "PRODUCT", UUID.fromString(productId), "FLAT", "3.00", TODAY);
            }
            List<String> orderedIds = order.stream().map(List::getFirst).toList();
            List<List<String>> expected = new ArrayList<>();
            for (var product : order) {
                boolean discounted = !product.get(1).equals(plain.toString());
                if (boundary.contains(product.getFirst())) {
                    expected.add(List.of(discounted ? "7.00" : "17.00", "PRODUCT", "FLAT", "3.00", "3.00"));
                } else {
                    expected.add(discounted ? List.of("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00")
                            : List.of("20.00", "", "", "", ""));
                }
            }
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            String smallPath = EXPORT + "?format=csv&categoryId=" + fiveHundred;
            api.download(admin, smallPath);

            statistics.clear();
            var smallFile = api.download(admin, smallPath);
            long smallCount = statistics.getPrepareStatementCount();
            statistics.clear();
            var largeFile = api.download(admin, EXPORT + "?format=csv");
            long largeCount = statistics.getPrepareStatementCount();

            var smallRows = parse("csv", smallFile.body());
            assertThat(ids(smallRows)).hasSize(500);
            assertThat(smallRows).anySatisfy(row -> assertThat(row.subList(DERIVED, 20))
                    .containsExactly("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00"));
            assertThat(smallCount).isPositive();
            assertThat(largeCount - smallCount).as("two more batches at three statements each")
                    .isLessThanOrEqualTo(6L);
            assertThat(largeCount).as("statements for three batches").isLessThan(50L);
            for (String format : List.of("csv", "xlsx")) {
                var rows = parse(format, format.equals("csv") ? largeFile.body()
                        : api.download(admin, EXPORT + "?format=xlsx").body());
                assertThat(ids(rows)).as(format).hasSize(1_201).doesNotHaveDuplicates()
                        .containsExactlyElementsOf(orderedIds);
                assertThat(rows.subList(1, rows.size()).stream().map(row -> row.subList(DERIVED, 20)).toList())
                        .as(format).containsExactlyElementsOf(expected);
            }
        }
    }

    @Test
    @Tag("sanity")
    void invalidFormatOrFiltersReturnTheBoundedInvalidRequestEnvelope() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            for (String query : List.of("", "?format=", "?format=pdf", "?format=CSV", "?format=csv%20",
                    "?format=csv&q=" + "a".repeat(101), "?format=csv&categoryId=x", "?format=xlsx&status=SOLD",
                    "?format=csv&reviewRequired=yes")) {
                var response = api.send("GET", EXPORT + query, admin, null);
                assertError(response, 400, "INVALID_REQUEST");
                assertThat(response.headers().firstValue("Content-Disposition")).as(query).isEmpty();
            }
        }
    }

    /**
     * R-7 and R-D5: exports running while another session renames Products to the end of the order and creates and
     * ends a Category Discount. Every file is one snapshot: each Product once, and all discounted or all undiscounted.
     */
    @Test
    @Tag("regression")
    void anExportDuringConcurrentCatalogAndDiscountCommitsIsOneSnapshot() throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            var editor = api.actor("ADMIN");
            UUID category = id(api.category(admin, "Snapshot category"));
            insertPricedProducts(api, category, 1_201, "'Bulk product ' || lpad(n::text, 5, '0')", "10.00");
            // The first names move to the end of the order: a non-snapshot paged read would skip or repeat rows.
            List<String> moving = api.database().query(
                    "SELECT id FROM products ORDER BY lower(name), id LIMIT 200", row -> row.getString(1));
            var withDiscount = List.of("9.00", "CATEGORY", "PERCENTAGE", "10", "1.00");
            var withoutDiscount = List.of("10.00", "", "", "", "");
            var stop = new AtomicBoolean();
            var renames = new AtomicInteger();
            var discounts = new AtomicInteger();
            var writer = CompletableFuture.runAsync(() -> {
                try {
                    for (int step = 0; !stop.get(); step++) {
                        if (step < moving.size()) {
                            String product = moving.get(step);
                            api.edit(editor, api.get(editor, product), Map.of("name", "Zz renamed " + product));
                            renames.incrementAndGet();
                        }
                        var created = discount(api, editor, "CATEGORY", category, "PERCENTAGE", "10", TODAY);
                        discounts.incrementAndGet();
                        DiscountTestApi.successful(api.send("POST", "/api/staff/discounts/" + created.get("id")
                                + "/end", editor, Map.of("version", created.get("version"))), 200);
                        discounts.incrementAndGet();
                    }
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            int exports = 0;
            int overlapping = 0;
            try {
                while (discounts.get() == 0 && !writer.isDone()) Thread.onSpinWait();
                while (overlapping < 3 && exports < 200 && !writer.isDone()) {
                    String format = exports % 2 == 0 ? "csv" : "xlsx";
                    int renamesBefore = renames.get();
                    int discountsBefore = discounts.get();
                    var rows = parse(format, api.download(admin, EXPORT + "?format=" + format).body());
                    if (renames.get() != renamesBefore && discounts.get() != discountsBefore) overlapping++;
                    assertThat(ids(rows)).as("export %d", exports).hasSize(1_201).doesNotHaveDuplicates();
                    assertThat(rows.subList(1, rows.size()).stream().map(row -> row.subList(DERIVED, 20)).distinct()
                            .toList()).as("export %d", exports).singleElement().isIn(withDiscount, withoutDiscount);
                    exports++;
                }
            } finally {
                stop.set(true);
                writer.get(60, TimeUnit.SECONDS);
            }
            assertThat(overlapping).as("exports that overlapped a rename and a Discount commit, of %d", exports)
                    .isGreaterThanOrEqualTo(3);
        }
    }

    /** R-4, R-D6: an export with a Discount logs no search text, Product name, Discount value, price or token. */
    @Test
    void exportsLogNeitherTheSearchTheTokenNorCatalogData(CapturedOutput output) throws Exception {
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            String marker = "secretmarker" + UUID.randomUUID().toString().substring(0, 8);
            UUID category = id(api.category(admin, "Log guard category"));
            var product = priced(api, admin, category, marker + " private tablet", "9876.54");
            var other = named(api, admin, category, "Unmatched private syrup", false);
            discount(api, admin, "PRODUCT", id(product), "FLAT", "4321.87", TODAY);
            for (String format : List.of("csv", "xlsx")) {
                var file = api.download(admin, EXPORT + "?format=" + format + "&q=" + marker);
                assertThat(file.statusCode()).isEqualTo(200);
                // Positive control: the searched Product and its Discount really are in the file.
                var row = parse(format, file.body()).get(1);
                assertThat(row.get(CatalogImportRules.NAME)).isEqualTo(product.get("name"));
                assertThat(row.subList(DERIVED, 20))
                        .containsExactly("5554.67", "PRODUCT", "FLAT", "4321.87", "4321.87");
            }
            assertError(api.send("GET", EXPORT + "?format=pdf&q=" + marker, admin, null), 400, "INVALID_REQUEST");
            // Positive control: capture sees the application's request logs, including both outcomes.
            assertThat(output.getAll()).contains("HTTP response status=200").contains("HTTP response status=400");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(marker, admin.token(),
                    (String) product.get("name"), (String) other.get("name"), "4321.87", "5554.67"));
        }
    }

    /** R-8. */
    @Test
    void exportsLeaveNoTemporaryFiles() throws Exception {
        Instant started = Instant.now();
        try (var api = start()) {
            var admin = api.actor("ADMIN");
            threeProducts(api, admin);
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

    static CatalogTestApi start() throws Exception {
        var api = CatalogTestApi.start(3, MovableDiscountCalendar.class);
        try {
            api.application().bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            return api;
        } catch (Exception failure) {
            api.close();
            throw failure;
        }
    }

    /** Created out of name order: an inactive priced Product, an unpriced equipment and a priced active medicine. */
    static List<Map<String, Object>> threeProducts(CatalogTestApi api, CatalogTestApi.Actor admin) throws Exception {
        UUID category = id(api.category(admin, "Export category " + UUID.randomUUID()));
        var inactive = api.equipment(admin, category);
        inactive = api.price(admin, api.edit(admin, inactive, Map.of("name", "Gamma inactive")), "5.00", null);
        var unpriced = api.equipment(admin, category);
        unpriced = api.edit(admin, unpriced, Map.of("name", "beta unpriced"));
        var medicine = CatalogTestApi.draft("MEDICINE", category);
        medicine.put("name", "Alpha medicine");
        medicine.put("brandName", "Alphabrand");
        medicine.put("manufacturer", "Synthetic Labs");
        medicine.put("description", "Synthetic description, with a comma");
        medicine.put("requireValidation", true);
        var active = api.price(admin, api.createProduct(admin, medicine), "11.50", "12.00");
        active = api.edit(admin, active, Map.of("active", true));
        assertThat(active).containsEntry("sellingPrice", "11.50").containsEntry("mrp", "12.00");
        return List.of(active, unpriced, inactive);
    }

    static Map<String, Object> named(CatalogTestApi api, CatalogTestApi.Actor admin, UUID category, String name,
            boolean requireValidation) throws Exception {
        var draft = CatalogTestApi.draft("EQUIPMENT", category);
        draft.put("name", name);
        draft.put("requireValidation", requireValidation);
        return api.createProduct(admin, draft);
    }

    /**
     * Synthetic equipment straight into PostgreSQL, named by a fixed, test-owned SQL expression over the series value
     * {@code n}, priced at {@code price} with no MRP so that {@code CurrentPrices} really prices it. Inactive, so the
     * public catalog is untouched.
     */
    static void insertPricedProducts(CatalogTestApi api, UUID category, int count, String nameSql, String price)
            throws Exception {
        api.database().update("""
                INSERT INTO products (id, kind, name, sale_unit, description, category_id, selling_price, active,
                    require_validation, version, created_at, updated_at)
                SELECT gen_random_uuid(), 'EQUIPMENT', %s, '1 piece',
                    'Synthetic bulk description ' || n, ?, ?, false, false, 0, now(), now()
                FROM generate_series(1, ?) n
                """.formatted(nameSql), category, new java.math.BigDecimal(price), count);
    }

    /** Fixture F4, its marker, Categories P and Q, Products A…G by key, and Discounts DA, DP and DE by name. */
    record F4(String mark, UUID p, UUID q, Map<String, Map<String, Object>> products,
              Map<String, Map<String, Object>> discounts) {
        String id(String key) { return (String) products.get(key).get("id"); }
    }

    /**
     * Fixture F4 (browser test plan section 3.3) through the real API on {@link DiscountTestApi#TODAY}: Category P
     * holds A (medicine 100.00 / MRP 120.00, review required), B (50.00), C (unpriced equipment), F (inactive 30.00) and
     * G (equipment 4.00); Category Q holds D (80.00) and E (12.50). Discounts: DA Product A 10 %, DP Category P flat
     * 5.00, DE Product E 13 %, all starting today with no end. Names carry the marker and sort A…G.
     */
    static F4 f4(CatalogTestApi api, CatalogTestApi.Actor admin) throws Exception {
        String mark = "f4" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        UUID p = id(api.category(admin, "Derived P " + mark));
        UUID q = id(api.category(admin, "Derived Q " + mark));
        Map<String, Map<String, Object>> created = new LinkedHashMap<>();
        var a = f4Draft("MEDICINE", p, mark, "a");
        a.put("requireValidation", true);
        created.put("a", active(api, admin, api.price(admin, api.createProduct(admin, a), "100.00", "120.00")));
        created.put("b", active(api, admin, api.price(admin, api.createProduct(admin,
                f4Draft("MEDICINE", p, mark, "b")), "50.00", null)));
        created.put("c", api.createProduct(admin, f4Draft("EQUIPMENT", p, mark, "c")));
        created.put("d", active(api, admin, api.price(admin, api.createProduct(admin,
                f4Draft("MEDICINE", q, mark, "d")), "80.00", null)));
        created.put("e", active(api, admin, api.price(admin, api.createProduct(admin,
                f4Draft("MEDICINE", q, mark, "e")), "12.50", null)));
        created.put("f", api.price(admin, api.createProduct(admin, f4Draft("MEDICINE", p, mark, "f")), "30.00",
                null));
        created.put("g", active(api, admin, api.price(admin, api.createProduct(admin,
                f4Draft("EQUIPMENT", p, mark, "g")), "4.00", null)));
        Map<String, Map<String, Object>> discounts = new LinkedHashMap<>();
        discounts.put("da", discount(api, admin, "PRODUCT", id(created.get("a")), "PERCENTAGE", "10", TODAY));
        discounts.put("dp", discount(api, admin, "CATEGORY", p, "FLAT", "5.00", TODAY));
        discounts.put("de", discount(api, admin, "PRODUCT", id(created.get("e")), "PERCENTAGE", "13", TODAY));
        Map<String, Map<String, Object>> products = new LinkedHashMap<>();
        for (String key : F4_KEYS) products.put(key, api.get(admin, created.get(key).get("id")));
        return new F4(mark, p, q, products, discounts);
    }

    static Map<String, Object> discount(CatalogTestApi api, CatalogTestApi.Actor admin, String targetType,
            UUID targetId, String kind, String value, LocalDate startsOn) throws Exception {
        return DiscountTestApi.successful(api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(
                UUID.randomUUID(), targetType, targetId, kind, value, startsOn, null)), 201);
    }

    /** An active equipment Product priced at {@code price} with no MRP. */
    static Map<String, Object> priced(CatalogTestApi api, CatalogTestApi.Actor admin, UUID category, String name,
            String price) throws Exception {
        var draft = CatalogTestApi.draft("EQUIPMENT", category);
        draft.put("name", name + " " + UUID.randomUUID());
        return active(api, admin, api.price(admin, api.createProduct(admin, draft), price, null));
    }

    /** The 15 stored cells for a Product, from its staff detail view (unguarded): the Ticket 22 row. */
    static List<String> storedRow(Map<String, Object> view) {
        return List.of(text(view.get("id")), text(view.get("version")), text(view.get("kind")), text(view.get("name")),
                text(view.get("brandName")), text(view.get("genericName")), text(view.get("dosageForm")),
                text(view.get("manufacturer")), text(view.get("categoryName")), text(view.get("saleUnit")),
                text(view.get("description")), text(view.get("requireValidation")), text(view.get("active")),
                text(view.get("sellingPrice")), text(view.get("mrp")));
    }

    /**
     * The five derived cells of a staff list item or detail view: {@code effectivePrice} and the {@code
     * appliedDiscount} target type, kind, value and saving, each empty where the API shows null (contract 4.2).
     */
    static List<String> derivedOf(Map<String, Object> view) {
        var applied = (Map<?, ?>) view.get("appliedDiscount");
        if (applied == null) return List.of(text(view.get("effectivePrice")), "", "", "", "");
        return List.of(text(view.get("effectivePrice")), text(applied.get("targetType")), text(applied.get("kind")),
                text(applied.get("value")), text(applied.get("saving")));
    }

    /** The section 4.3 success headers, with Tomcat's optional space before {@code charset}. */
    static void assertFile(HttpResponse<byte[]> response, String format) {
        assertThat(response.statusCode()).isEqualTo(200);
        var headers = response.headers();
        assertThat(headers.firstValue("Content-Type")).hasValueSatisfying(type -> assertThat(type)
                .matches("csv".equals(format) ? "text/csv; ?charset=UTF-8" : XLSX_TYPE));
        assertThat(headers.allValues("Content-Disposition"))
                .containsExactly("attachment; filename=\"medi-wish-catalog-20200115." + format + "\"");
        assertThat(headers.allValues("Content-Length")).containsExactly(Integer.toString(response.body().length));
        assertThat(headers.allValues("X-Content-Type-Options")).containsExactly("nosniff");
        assertThat(headers.allValues("Cache-Control")).containsExactly("no-store");
        assertThat(headers.firstValue("X-Request-ID")).isPresent();
    }

    static List<List<String>> parse(String format, byte[] bytes) throws IOException {
        return "csv".equals(format) ? csv(bytes) : xlsx(bytes);
    }

    static List<List<String>> csv(byte[] bytes) throws IOException {
        try (CsvReader<CsvRecord> reader = CsvReader.builder().detectBomHeader(true)
                .ofCsvRecord(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            return reader.stream().map(CsvRecord::getFields).toList();
        }
    }

    /** Every sheet row as 20 strings; a cell without a value reads as empty, like an empty CSV field. */
    static List<List<String>> xlsx(byte[] bytes) throws IOException {
        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(bytes))) {
            List<List<String>> rows = new ArrayList<>();
            for (var row : workbook.getFirstSheet().read()) {
                assertThat(row.getCellCount()).isLessThanOrEqualTo(CatalogExportRows.HEADERS.size());
                List<String> cells = new ArrayList<>();
                for (int column = 0; column < CatalogExportRows.HEADERS.size(); column++) {
                    Cell cell = column < row.getCellCount() ? row.getCell(column) : null;
                    cells.add(cell == null || cell.getValue() == null ? "" : cell.asString());
                }
                rows.add(cells);
            }
            return rows;
        }
    }

    /** Every cell with a value in every row of the first sheet is a string cell, including the derived numbers. */
    static void assertStringCells(byte[] xlsx) throws Exception {
        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(xlsx))) {
            assertThat(workbook.getFirstSheet().read()).allSatisfy(row -> assertThat(row.stream()
                    .filter(cell -> cell != null && cell.getValue() != null).map(Cell::getType))
                    .containsOnly(CellType.STRING));
        }
    }

    static List<String> ids(List<List<String>> rows) {
        return rows.subList(1, rows.size()).stream().map(List::getFirst).toList();
    }

    /** Data rows keyed by their {@code id} cell, in file order. */
    static Map<String, List<String>> rowsById(List<List<String>> rows) {
        Map<String, List<String>> byId = new LinkedHashMap<>();
        for (var row : rows.subList(1, rows.size())) assertThat(byId.put(row.getFirst(), row)).isNull();
        return byId;
    }

    static Map<String, Map<String, Object>> byId(List<Map<String, Object>> items) {
        Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
        for (var item : items) byId.put((String) item.get("id"), item);
        return byId;
    }

    static List<String> listIds(CatalogTestApi api, CatalogTestApi.Actor actor, String filter) throws Exception {
        return listItems(api, actor, filter).stream().map(item -> (String) item.get("id")).toList();
    }

    /** Every staff list item for the filter, across all pages, in list order. */
    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> listItems(CatalogTestApi api, CatalogTestApi.Actor actor, String filter)
            throws Exception {
        List<Map<String, Object>> found = new ArrayList<>();
        for (int page = 0; ; page++) {
            var response = api.send("GET", "/api/staff/products?size=50&page=" + page + "&" + filter, actor, null);
            assertThat(response.statusCode()).isEqualTo(200);
            var body = json(response);
            var items = (List<?>) body.get("items");
            for (Object item : items) found.add((Map<String, Object>) item);
            long total = ((Number) body.get("totalItems")).longValue();
            if (found.size() >= total) return found;
            assertThat(items).as("page %d ended the list at %d of %d ids", page, found.size(), total).isNotEmpty();
        }
    }

    static UUID id(Map<String, Object> object) { return UUID.fromString((String) object.get("id")); }

    /**
     * IT-D2, Ticket 16's greatest-Discount cases, with the expected cells by Product id: (a) a larger Category flat
     * beats a Product percentage; (b) on equal savings the Product one appears; (c) a Category flat at or above two
     * members' prices is skipped for them only.
     */
    private static Map<String, List<String>> greatestDiscounts(CatalogTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        UUID larger = id(api.category(admin, "Larger category " + UUID.randomUUID()));
        var x = priced(api, admin, larger, "Greatest X", "100.00");
        discount(api, admin, "PRODUCT", id(x), "PERCENTAGE", "10", TODAY);
        discount(api, admin, "CATEGORY", larger, "FLAT", "15.00", TODAY);
        UUID tied = id(api.category(admin, "Tied category " + UUID.randomUUID()));
        var y = priced(api, admin, tied, "Greatest Y", "200.00");
        discount(api, admin, "CATEGORY", tied, "FLAT", "10.00", TODAY);
        discount(api, admin, "PRODUCT", id(y), "PERCENTAGE", "5", TODAY);
        UUID over = id(api.category(admin, "Over-price category " + UUID.randomUUID()));
        var equal = priced(api, admin, over, "Greatest Z equal", "20.00");
        var below = priced(api, admin, over, "Greatest Z below", "15.00");
        var above = priced(api, admin, over, "Greatest Z above", "50.00");
        discount(api, admin, "CATEGORY", over, "FLAT", "20.00", TODAY);

        Map<String, List<String>> expected = new LinkedHashMap<>();
        expected.put((String) x.get("id"), List.of("85.00", "CATEGORY", "FLAT", "15.00", "15.00"));
        expected.put((String) y.get("id"), List.of("190.00", "PRODUCT", "PERCENTAGE", "5", "10.00"));
        expected.put((String) equal.get("id"), List.of("20.00", "", "", "", ""));
        expected.put((String) below.get("id"), List.of("15.00", "", "", "", ""));
        expected.put((String) above.get("id"), List.of("30.00", "CATEGORY", "FLAT", "20.00", "20.00"));
        return expected;
    }

    private static Map<String, Object> active(CatalogTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> product) throws Exception {
        return api.edit(admin, product, Map.of("active", true));
    }

    private static Map<String, Object> f4Draft(String kind, UUID category, String mark, String key) {
        var draft = CatalogTestApi.draft(kind, category);
        draft.put("name", "Derived " + key.toUpperCase() + " " + mark);
        if (kind.equals("EQUIPMENT")) draft.put("manufacturer", "Synthetic Devices");
        return draft;
    }

    private static String fileName(HttpResponse<byte[]> response) {
        assertThat(response.statusCode()).isEqualTo(200);
        String disposition = response.headers().firstValue("Content-Disposition").orElseThrow();
        assertThat(disposition).startsWith("attachment; filename=\"").endsWith("\"");
        return disposition.substring("attachment; filename=\"".length(), disposition.length() - 1);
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

    private static String text(Object value) { return value == null ? "" : value.toString(); }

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
