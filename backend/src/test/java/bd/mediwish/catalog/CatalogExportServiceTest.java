package bd.mediwish.catalog;

import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.CsvRecord;
import jakarta.persistence.EntityManager;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;

import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class CatalogExportServiceTest {
    private static final UUID CATEGORY_ID = UUID.fromString("0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20");
    private final ProductRepository products = mock(ProductRepository.class);
    private final EntityManager entityManager = mock(EntityManager.class);
    private static final UUID PRODUCT_ID = UUID.fromString("6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14");
    private static final LocalDate TODAY = LocalDate.of(2020, 1, 15);
    private final DiscountCalendar calendar = spy(new DiscountCalendar(Clock.fixed(
            Instant.parse("2020-01-15T06:00:00Z"), ZoneOffset.UTC)));
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final CatalogExportService service = new CatalogExportService(products, entityManager, calendar, prices);

    @Test
    void everyMatchingProductIsWrittenInBatchesOfFiveHundredWithTheContextCleared() throws IOException {
        var product = product();
        when(products.search(eq("%na%"), eq(CATEGORY_ID), eq("ACTIVE"), eq(true), any(Pageable.class)))
                .thenAnswer(call -> {
                    Pageable page = call.getArgument(4);
                    int size = page.getPageNumber() < 2 ? 500 : 1;
                    return new PageImpl<>(Collections.nCopies(size, product), page, 1_001);
                });

        Path file = service.export(CatalogExportFormat.CSV, "Na", CATEGORY_ID, ProductStatus.ACTIVE, true).file();
        try {
            var pages = ArgumentCaptor.forClass(Pageable.class);
            verify(products, times(3)).search(eq("%na%"), eq(CATEGORY_ID), eq("ACTIVE"), eq(true), pages.capture());
            assertThat(pages.getAllValues()).containsExactly(PageRequest.of(0, 500), PageRequest.of(1, 500),
                    PageRequest.of(2, 500));
            verify(entityManager, times(3)).clear();
            try (var reader = CsvReader.builder().detectBomHeader(true).ofCsvRecord(file, StandardCharsets.UTF_8)) {
                var records = reader.stream().toList();
                assertThat(records).hasSize(1 + 1_001);
                assertThat(records.getFirst().getFields()).isEqualTo(CatalogExportRows.HEADERS);
            }
        } finally {
            Files.deleteIfExists(file);
        }
    }

    /** U-S1: no match still gives a header-only file after one search. */
    @Test
    void noMatchWritesOnlyTheHeaderAfterOneSearch() throws IOException {
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> new PageImpl<>(List.<Product>of(), call.getArgument(4), 0));

        Path file = service.export(CatalogExportFormat.CSV, null, null, null, false).file();
        try {
            verify(products, times(1)).search(any(), any(), any(), any(), any(Pageable.class));
            verify(entityManager, times(1)).clear();
            assertThat(csv(file)).containsExactly(CatalogExportRows.HEADERS);
        } finally {
            Files.deleteIfExists(file);
        }
    }

    /** U-S1: exactly one full batch needs no second search. */
    @Test
    void exactlyOneFullBatchIsReadWithOneSearch() throws IOException {
        var product = product();
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> new PageImpl<>(Collections.nCopies(500, product), call.getArgument(4), 500));

        Path file = service.export(CatalogExportFormat.CSV, null, null, null, false).file();
        try {
            verify(products, times(1)).search(any(), any(), any(), any(), eq(PageRequest.of(0, 500)));
            verify(entityManager, times(1)).clear();
            assertThat(csv(file)).hasSize(1 + 500);
        } finally {
            Files.deleteIfExists(file);
        }
    }

    /** U-S1: the service writes a workbook with the header and one row per Product. */
    @Test
    void anXlsxExportHoldsTheHeaderAndEveryProduct() throws IOException {
        var product = product();
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> new PageImpl<>(List.of(product, product), call.getArgument(4), 2));

        var price = discounted();
        when(prices.forProducts(any(), eq(TODAY))).thenReturn(Map.of(PRODUCT_ID, price));

        Path file = service.export(CatalogExportFormat.XLSX, null, null, null, false).file();
        try (var workbook = new ReadableWorkbook(file.toFile())) {
            assertThat(file.getFileName().toString()).startsWith("medi-wish-catalog-").endsWith(".xlsx");
            var rows = workbook.getFirstSheet().read().stream()
                    .map(row -> row.stream().map(Cell::asString).toList()).toList();
            assertThat(rows).hasSize(3);
            assertThat(rows.getFirst()).isEqualTo(CatalogExportRows.HEADERS);
            assertThat(rows.get(1)).isEqualTo(CatalogExportRows.row(product, price));
            assertThat(rows.get(1).subList(15, 20)).containsExactly("10.35", "PRODUCT", "PERCENTAGE", "10", "1.15");
        } finally {
            Files.deleteIfExists(file);
        }
    }

    /** U-S2: a failed page is rethrown and the temporary file this call created is removed. */
    @Test
    void aFailedPageIsRethrownAndLeavesNoTemporaryFile() throws IOException {
        var product = product();
        var failure = new DataAccessResourceFailureException("synthetic");
        for (var format : CatalogExportFormat.values()) {
            Set<Path> before = exportFiles();
            Set<Path> created = new HashSet<>();
            doAnswer(call -> {
                Pageable page = call.getArgument(4);
                if (page.getPageNumber() == 1) {
                    created.addAll(createdSince(before, format));
                    throw failure;
                }
                return new PageImpl<>(Collections.nCopies(500, product), page, 1_001);
            }).when(products).search(any(), any(), any(), any(), any(Pageable.class));

            assertThatThrownBy(() -> service.export(format, null, null, null, false)).isSameAs(failure);

            assertThat(created).as("%s file created by this call", format).isNotEmpty();
            assertThat(created).allSatisfy(path -> assertThat(path).doesNotExist());
        }
    }

    /** U-S2: a write failure is wrapped as UncheckedIOException and the temporary file is removed. */
    @Test
    void aWriteFailureIsUncheckedAndLeavesNoTemporaryFile() throws IOException {
        var product = product();
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> new PageImpl<>(List.of(product), call.getArgument(4), 1));
        var failure = new IOException("synthetic");
        Set<Path> before = exportFiles();
        Set<Path> created = new HashSet<>();
        var sink = mock(CatalogExportSink.class);
        doAnswer(call -> {
            created.addAll(createdSince(before, CatalogExportFormat.CSV));
            throw failure;
        }).when(sink).row(any());

        try (var open = mockStatic(CatalogExportSink.class)) {
            open.when(() -> CatalogExportSink.open(eq(CatalogExportFormat.CSV), any(OutputStream.class)))
                    .thenReturn(sink);

            assertThatThrownBy(() -> service.export(CatalogExportFormat.CSV, null, null, null, false))
                    .isInstanceOf(UncheckedIOException.class).hasCause(failure);
        }

        assertThat(created).isNotEmpty();
        assertThat(created).allSatisfy(path -> assertThat(path).doesNotExist());
    }

    /** U-S2: when the sink cannot open, the output stream is still closed so the temporary file is removed. */
    @Test
    void aSinkThatFailsToOpenLeavesNoTemporaryFile() throws IOException {
        var failure = new IOException("synthetic");
        Set<Path> before = exportFiles();
        Set<Path> created = new HashSet<>();

        try (var open = mockStatic(CatalogExportSink.class)) {
            open.when(() -> CatalogExportSink.open(eq(CatalogExportFormat.XLSX), any(OutputStream.class)))
                    .thenAnswer(call -> {
                        created.addAll(createdSince(before, CatalogExportFormat.XLSX));
                        throw failure;
                    });

            assertThatThrownBy(() -> service.export(CatalogExportFormat.XLSX, null, null, null, false))
                    .isInstanceOf(UncheckedIOException.class).hasCause(failure);
        }

        assertThat(created).isNotEmpty();
        assertThat(created).allSatisfy(path -> assertThat(path).doesNotExist());
        verifyNoInteractions(products);
    }

    @Test
    void theFileNameUsesTheBusinessDateAndFormatExtension() {
        assertThat(CatalogExportService.fileName(CatalogExportFormat.CSV, TODAY))
                .isEqualTo("medi-wish-catalog-20200115.csv");
        assertThat(CatalogExportService.fileName(CatalogExportFormat.XLSX, TODAY))
                .isEqualTo("medi-wish-catalog-20200115.xlsx");
    }

    /** U-D8: each batch is priced once, every batch and the file name use the one date read at the start. */
    @Test
    @SuppressWarnings("unchecked")
    void everyBatchIsPricedOnceWithTheSameDateAndTheFileNameUsesIt() throws IOException {
        var product = product();
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> {
                    Pageable page = call.getArgument(4);
                    int size = page.getPageNumber() < 2 ? 500 : 1;
                    return new PageImpl<>(Collections.nCopies(size, product), page, 1_001);
                });
        when(prices.forProducts(any(), any(LocalDate.class))).thenReturn(Map.of(PRODUCT_ID, discounted()));

        var export = service.export(CatalogExportFormat.CSV, null, null, null, false);
        try {
            var batches = ArgumentCaptor.forClass(java.util.Collection.class);
            var dates = ArgumentCaptor.forClass(LocalDate.class);
            verify(prices, times(3)).forProducts(batches.capture(), dates.capture());
            assertThat(batches.getAllValues()).extracting(java.util.Collection::size).containsExactly(500, 500, 1);
            assertThat(dates.getAllValues()).containsOnly(TODAY);
            verify(calendar, times(1)).today();
            assertThat(export.fileName()).isEqualTo("medi-wish-catalog-20200115.csv");
            var rows = csv(export.file());
            assertThat(rows).hasSize(1 + 1_001);
            assertThat(rows.subList(1, rows.size())).allSatisfy(row ->
                    assertThat(row.subList(15, 20)).containsExactly("10.35", "PRODUCT", "PERCENTAGE", "10", "1.15"));
        } finally {
            Files.deleteIfExists(export.file());
        }
    }

    /** U-D9: a pricing failure is rethrown and the temporary file this call created is removed. */
    @Test
    void aPricingFailureIsRethrownAndLeavesNoTemporaryFile() throws IOException {
        var product = product();
        when(products.search(any(), any(), any(), any(), any(Pageable.class)))
                .thenAnswer(call -> new PageImpl<>(List.of(product), call.getArgument(4), 1));
        var failure = new IllegalStateException("synthetic");
        Set<Path> before = exportFiles();
        Set<Path> created = new HashSet<>();
        when(prices.forProducts(any(), any(LocalDate.class))).thenAnswer(call -> {
            created.addAll(createdSince(before, CatalogExportFormat.CSV));
            throw failure;
        });

        assertThatThrownBy(() -> service.export(CatalogExportFormat.CSV, null, null, null, false)).isSameAs(failure);

        assertThat(created).isNotEmpty();
        assertThat(created).allSatisfy(path -> assertThat(path).doesNotExist());
    }

    /** 11.50 with a 10 % Product Discount: saving 1.15, price 10.35. */
    private static EffectivePrice discounted() {
        var discount = PriceCalculatorTest.candidate("00000000-0000-4000-8000-000000000001",
                DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10", TODAY.minusDays(1), null);
        return PriceCalculator.price(PriceCalculatorTest.PRODUCT, PriceCalculatorTest.CATEGORY,
                Money.parse("11.50"), null, List.of(discount), TODAY);
    }

    private static Set<Path> exportFiles() throws IOException {
        try (Stream<Path> files = Files.list(Path.of(System.getProperty("java.io.tmpdir")))) {
            return files.filter(path -> path.getFileName().toString().startsWith("medi-wish-catalog-"))
                    .collect(Collectors.toSet());
        }
    }

    /** The export files of this format that appeared after {@code before}; other sessions' older files are ignored. */
    private static Set<Path> createdSince(Set<Path> before, CatalogExportFormat format) throws IOException {
        var created = new HashSet<>(exportFiles());
        created.removeAll(before);
        created.removeIf(path -> !path.getFileName().toString().endsWith("." + format.extension()));
        return created;
    }

    private static List<List<String>> csv(Path file) throws IOException {
        try (var reader = CsvReader.builder().detectBomHeader(true).ofCsvRecord(file, StandardCharsets.UTF_8)) {
            return reader.stream().map(CsvRecord::getFields).toList();
        }
    }

    private static Product product() {
        var product = mock(Product.class);
        var category = mock(Category.class);
        when(category.name()).thenReturn("Synthetic supplies");
        when(product.id()).thenReturn(PRODUCT_ID);
        when(product.kind()).thenReturn(ProductKind.EQUIPMENT);
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("Synthetic gauze", null, null, null, null,
                "Box", null, CATEGORY_ID, false, true));
        when(product.category()).thenReturn(category);
        when(product.sellingPrice()).thenReturn(Money.parse("11.50"));
        return product;
    }
}
