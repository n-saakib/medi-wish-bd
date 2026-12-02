package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.MDC;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class CatalogImportServiceTest {
    private static final UUID PAIN = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000001");
    private static final UUID P1 = UUID.fromString("10000000-0000-4000-8000-000000000001");
    private static final UUID P2 = UUID.fromString("20000000-0000-4000-8000-000000000002");
    private static final UUID IMPORT = UUID.fromString("3c000000-0000-4000-8000-000000000003");
    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00.123456Z");

    private final ProductService service = mock(ProductService.class);
    private final ProductRepository products = mock(ProductRepository.class);
    private final CategoryRepository categories = mock(CategoryRepository.class);
    private final CatalogImportRepository imports = mock(CatalogImportRepository.class);
    private final PlatformTransactionManager manager = mock(PlatformTransactionManager.class);
    private final EntityManager entities = mock(EntityManager.class);
    private final CatalogImportService importer = new CatalogImportService(service, products, categories, imports,
            Clock.fixed(Instant.parse("2026-12-01T00:00:00.123456789Z"), ZoneOffset.UTC), manager, entities);
    private final Map<UUID, Product> stored = new HashMap<>();

    CatalogImportServiceTest() {
        when(manager.getTransaction(any())).thenAnswer(invocation -> new SimpleTransactionStatus());
        var category = mock(Category.class);
        when(category.id()).thenReturn(PAIN);
        when(category.name()).thenReturn("Pain");
        when(categories.findPage(false, Pageable.unpaged())).thenReturn(new PageImpl<>(List.of(category)));
        when(imports.insertIfAbsent(any(), any(), any(), any(), any())).thenReturn(1);
        when(products.findByIdForUpdate(any())).thenAnswer(i -> Optional.ofNullable(stored.get(i.<UUID>getArgument(0))));
        when(products.findAllById(any())).thenAnswer(i -> {
            var found = new ArrayList<Product>();
            for (UUID id : i.<Iterable<UUID>>getArgument(0)) if (stored.containsKey(id)) found.add(stored.get(id));
            return found;
        });
    }

    @AfterEach
    void clearRequestId() { MDC.remove("requestId"); }

    @Test
    void previewCallsNoCommandAndTakesNoLock() {
        product(P1, "10.00");
        byte[] file = csv(create("New one"), update(P1, "Renamed", "11.00"));

        var report = contract(importer.preview(file, "products.csv", staff(UserRole.MODERATOR)));

        assertThat(report).isEqualTo(new CatalogImportReport(false, 2, 1, 1, 0, 1, 0, List.of()));
        verify(products).findAllById(argThat(ids -> List.copyOf((java.util.Collection<UUID>) ids).equals(List.of(P1))));
        verify(products, never()).findByIdForUpdate(any());
        verifyNoInteractions(service, imports);
    }

    @Test
    void applyLocksUpdateRowsInAscendingIdOrderBeforeEvaluatingAndNeverUsesFindAllById() {
        var second = product(P2, null);
        var first = product(P1, null);
        byte[] file = csv(update(P2, "Second renamed", ""), update(P1, "First renamed", ""));

        var report = contract(importer.apply(IMPORT, file, "products.CSV", staff(UserRole.MODERATOR)));

        assertThat(report.applied()).isTrue();
        var order = inOrder(products, categories, first, second, service);
        order.verify(products).findByIdForUpdate(P1);
        order.verify(products).findByIdForUpdate(P2);
        order.verify(categories).findPage(false, Pageable.unpaged());
        order.verify(service).updateCatalogForImport(eq(P1), any(), eq(5L), any());
        order.verify(service).updateCatalogForImport(eq(P2), any(), eq(5L), any());
        verify(products, never()).findAllById(any());
    }

    @Test
    void applyLocksWithoutAutoFlushThenDetachesTheEvaluatedProductsAndEachExecutedRow() {
        product(P1, null);
        product(P2, null);
        byte[] file = csv(update(P2, "Second renamed", ""), update(P1, "First renamed", ""), create("New one"));
        when(service.createForImport(any(), any(), any(), any())).thenReturn(new CatalogCreation<>(view(UUID.randomUUID(), 0), true));

        assertThat(contract(importer.apply(IMPORT, file, "products.csv", staff(UserRole.MODERATOR))).applied()).isTrue();

        var order = inOrder(entities, products, service);
        order.verify(entities).setFlushMode(jakarta.persistence.FlushModeType.COMMIT);
        order.verify(products).findByIdForUpdate(P1);
        order.verify(products).findByIdForUpdate(P2);
        order.verify(entities).setFlushMode(jakarta.persistence.FlushModeType.AUTO);
        order.verify(entities).flush();
        order.verify(entities).clear();
        order.verify(service).updateCatalogForImport(eq(P1), any(), eq(5L), any());
        order.verify(entities).flush();
        order.verify(entities).clear();
        order.verify(service).updateCatalogForImport(eq(P2), any(), eq(5L), any());
        order.verify(entities).flush();
        order.verify(entities).clear();
        order.verify(service).createForImport(any(), any(), any(), any());
        order.verify(entities).flush();
        order.verify(entities).clear();
        order.verifyNoMoreInteractions();
    }

    @Test
    void applyWithAProblemCallsNoCommandAndMarksRollback() {
        product(P1, null);
        var noSaleUnit = create("Broken");
        noSaleUnit.remove("saleUnit");
        byte[] file = csv(update(P1, "Renamed", ""), noSaleUnit);

        var report = contract(importer.apply(IMPORT, file, "products.csv", staff(UserRole.ADMIN)));

        assertThat(report.applied()).isFalse();
        assertThat(report.problemRows()).isOne();
        assertThat(report.updated()).isOne();
        assertThat(report.problems()).containsExactly(new CatalogImportReport.Problem(3, "saleUnit", "REQUIRED", "Broken"));
        assertThat(committed().isRollbackOnly()).isTrue();
        verifyNoInteractions(service);
        verify(imports, never()).complete(any(), anyInt(), anyInt(), anyInt(), anyInt());
    }

    @Test
    void applyRunsUpdatesByAscendingIdThenCreatesInFileOrderAndRecordsTheImport() {
        product(P1, null);
        product(P2, null);
        var created = view(UUID.randomUUID(), 0);
        when(service.createForImport(any(), any(), any(), any())).thenReturn(new CatalogCreation<>(created, true));
        MDC.put("requestId", "request-21");
        byte[] file = csv(create("Alpha"), update(P2, "Two", ""), create("Beta"), update(P1, "One", ""));
        var moderator = staff(UserRole.MODERATOR);

        var report = contract(importer.apply(IMPORT, file, "products.csv", moderator));

        assertThat(report).isEqualTo(new CatalogImportReport(true, 4, 2, 2, 0, 0, 0, List.of()));
        var fields = ArgumentCaptor.forClass(ProductRules.CatalogFields.class);
        var order = inOrder(service, imports);
        order.verify(service).updateCatalogForImport(eq(P1), any(), eq(5L), eq(moderator));
        order.verify(service).updateCatalogForImport(eq(P2), any(), eq(5L), eq(moderator));
        order.verify(service, org.mockito.Mockito.times(2)).createForImport(any(), eq(ProductKind.MEDICINE), fields.capture(), eq(moderator));
        order.verify(imports).complete(IMPORT, 2, 2, 0, 0);
        order.verify(imports).flush();
        assertThat(fields.getAllValues()).extracting(ProductRules.CatalogFields::name).containsExactly("Alpha", "Beta");
        assertThat(fields.getAllValues()).extracting(ProductRules.CatalogFields::active).containsOnly(false);
        verify(imports).insertIfAbsent(IMPORT, sha256(file), moderator.userId(), NOW, "request-21");
        verify(service, never()).updatePricingForImport(any(), any(), any(), anyLong(), any());
        assertThat(committed().isRollbackOnly()).isFalse();
    }

    @Test
    void theVersionReturnedByOneCommandIsPassedToTheNext() {
        product(P1, "10.00");
        UUID newId = UUID.randomUUID();
        when(service.updatePricingForImport(eq(P1), any(), any(), eq(5L), any())).thenReturn(view(P1, 6));
        when(service.createForImport(any(), any(), any(), any())).thenReturn(new CatalogCreation<>(view(newId, 0), true));
        when(service.updatePricingForImport(eq(newId), any(), any(), eq(0L), any())).thenReturn(view(newId, 1));
        var priced = update(P1, "Napa", "12.50");
        var activated = create("Fresh");
        activated.put("sellingPrice", "5.00");
        activated.put("mrp", "6.00");
        activated.put("active", "true");
        var admin = staff(UserRole.ADMIN);

        contract(importer.apply(IMPORT, csv(priced, activated), "products.csv", admin));

        var order = inOrder(service);
        order.verify(service).updatePricingForImport(eq(P1), money("12.50"), eq(null), eq(5L), eq(admin));
        order.verify(service).updateCatalogForImport(eq(P1), any(), eq(6L), eq(admin));
        order.verify(service).createForImport(any(), eq(ProductKind.MEDICINE), argThat(f -> !f.active()), eq(admin));
        order.verify(service).updatePricingForImport(eq(newId), money("5.00"), money("6.00"), eq(0L), eq(admin));
        order.verify(service).updateCatalogForImport(eq(newId), argThat(ProductRules.CatalogFields::active), eq(1L), eq(admin));
    }

    @Test
    void aReplayReturnsTheStoredCountsAndRunsNothing() {
        byte[] file = csv(create("Alpha"));
        when(imports.insertIfAbsent(any(), any(), any(), any(), any())).thenReturn(0);
        var previous = stored(sha256(file));
        when(imports.findById(IMPORT)).thenReturn(Optional.of(previous));

        var report = contract(importer.apply(IMPORT, file, "products.csv", staff(UserRole.MODERATOR)));

        assertThat(report).isEqualTo(new CatalogImportReport(true, 6, 2, 3, 1, 1, 0, List.of()));
        verifyNoInteractions(service);
        verify(products, never()).findByIdForUpdate(any());
        verify(imports, never()).existsCreatingImport(any());
    }

    @Test
    void theSameImportIdWithAnotherFileIsAConflict() {
        when(imports.insertIfAbsent(any(), any(), any(), any(), any())).thenReturn(0);
        var previous = stored("a".repeat(64));
        when(imports.findById(IMPORT)).thenReturn(Optional.of(previous));

        assertThatThrownBy(() -> importer.apply(IMPORT, csv(create("Alpha")), "products.csv", staff(UserRole.ADMIN)))
                .isInstanceOf(IdConflictException.class);
        verifyNoInteractions(service);
        verify(manager).rollback(any());
    }

    @Test
    void aCreatingFileImportedBeforeIsAlreadyApplied() {
        byte[] file = csv(create("Alpha"));
        when(imports.existsCreatingImport(sha256(file))).thenReturn(true);

        assertThatThrownBy(() -> importer.apply(UUID.randomUUID(), file, "products.csv", staff(UserRole.ADMIN)))
                .isInstanceOf(ImportAlreadyAppliedException.class);
        verifyNoInteractions(service);
        verify(products, never()).findByIdForUpdate(any());
        verify(manager).rollback(any());
    }

    @Test
    void atMostOneHundredProblemsAreListedWhileProblemRowsCountsAll() {
        var rows = new ArrayList<Map<String, String>>();
        for (int i = 0; i < 60; i++) {
            var row = create("Row " + i);
            row.remove("saleUnit");
            row.put("requireValidation", "maybe");
            rows.add(row);
        }
        rows.add(create("Valid"));

        var report = contract(importer.preview(csv(rows.toArray(Map[]::new)), "products.csv", staff(UserRole.MODERATOR)));

        assertThat(report.rows()).isEqualTo(61);
        assertThat(report.problemRows()).isEqualTo(60);
        assertThat(report.created()).isOne();
        assertThat(report.problems()).hasSize(100);
        assertThat(report.problems().getFirst()).isEqualTo(new CatalogImportReport.Problem(2, "saleUnit", "REQUIRED", "Row 0"));
        assertThat(report.problems().getLast()).isEqualTo(new CatalogImportReport.Problem(51, "requireValidation", "INVALID", "Row 49"));
    }

    @Test
    void aWrongExtensionOrMismatchedContentIsAnInvalidFile() {
        byte[] text = csv(create("Alpha"));
        byte[] workbook = ImportFixtures.xlsx(List.of(List.copyOf(ImportFixtures.HEADER)));
        var admin = staff(UserRole.ADMIN);
        for (var call : List.<Runnable>of(
                () -> importer.preview(text, "products.txt", admin),
                () -> importer.preview(text, "products.xlsm", admin),
                () -> importer.preview(text, "products.xlsx", admin),
                () -> importer.preview(workbook, "products.csv", admin),
                () -> importer.preview(new byte[0], "products.csv", admin),
                () -> importer.preview(text, null, admin),
                () -> importer.apply(IMPORT, text, "products", admin))) {
            assertThatThrownBy(call::run).isInstanceOf(InvalidImportFileException.class);
        }
        verifyNoInteractions(service, imports, products);
    }

    @Test
    void anActorWithoutCatalogAccessIsRefusedBeforeTheFileIsRead() {
        assertThatThrownBy(() -> importer.preview(null, null, staff(UserRole.CUSTOMER)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        assertThatThrownBy(() -> importer.apply(IMPORT, null, null, staff(UserRole.DELIVERY_PERSON)))
                .isInstanceOf(CatalogAccessDeniedException.class);
        verifyNoInteractions(service, imports, products, categories, manager);
    }

    private TransactionStatus committed() {
        var status = ArgumentCaptor.forClass(TransactionStatus.class);
        verify(manager).commit(status.capture());
        return status.getValue();
    }

    private Product product(UUID id, String price) {
        var product = mock(Product.class);
        var category = mock(Category.class);
        when(category.id()).thenReturn(PAIN);
        when(category.name()).thenReturn("Pain");
        when(product.id()).thenReturn(id);
        when(product.kind()).thenReturn(ProductKind.MEDICINE);
        when(product.category()).thenReturn(category);
        when(product.version()).thenReturn(5L);
        when(product.sellingPrice()).thenReturn(price == null ? null : Money.parse(price));
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("Napa", null, "Paracetamol", null,
                "Tablet", "Strip", null, PAIN, false, false));
        stored.put(id, product);
        return product;
    }

    /** Every report keeps its counts consistent; a replay also lists no problems. */
    private static CatalogImportReport contract(CatalogImportReport report) {
        assertThat(report.rows()).isGreaterThanOrEqualTo(1);
        assertThat(report.created() + report.updated() + report.unchanged() + report.problemRows())
                .isEqualTo(report.rows());
        assertThat(report.priceCellsIgnored()).isBetween(0, report.rows());
        if (report.applied()) {
            assertThat(report.problemRows()).isZero();
            assertThat(report.problems()).isEmpty();
        }
        return report;
    }

    private static CatalogImport stored(String sha256) {
        var previous = mock(CatalogImport.class);
        when(previous.fileSha256()).thenReturn(sha256);
        when(previous.createdCount()).thenReturn(2);
        when(previous.updatedCount()).thenReturn(3);
        when(previous.unchangedCount()).thenReturn(1);
        when(previous.priceCellsIgnored()).thenReturn(1);
        return previous;
    }

    private static Map<String, String> create(String name) {
        var values = new HashMap<String, String>();
        values.put("kind", "MEDICINE");
        values.put("name", name);
        values.put("genericName", "Paracetamol");
        values.put("dosageForm", "Tablet");
        values.put("category", "Pain");
        values.put("saleUnit", "Strip");
        values.put("requireValidation", "false");
        return values;
    }

    private static Map<String, String> update(UUID id, String name, String price) {
        var values = create(name);
        values.put("id", id.toString());
        values.put("version", "5");
        values.put("active", "false");
        values.put("sellingPrice", price);
        return values;
    }

    @SafeVarargs
    private static byte[] csv(Map<String, String>... rows) {
        var lines = new ArrayList<String>();
        lines.add(ImportFixtures.headerLine());
        for (var row : rows) {
            lines.add(String.join(",", CatalogImportRules.COLUMNS.stream().map(c -> row.getOrDefault(c, "")).toList()));
        }
        return ImportFixtures.csv(lines.toArray(String[]::new));
    }

    private static ProductVersion view(UUID id, long version) {
        return new ProductVersion(id, version);
    }

    /** Money has no value equality, so match by comparison. */
    private static Money money(String amount) {
        return argThat(value -> value != null && value.compareTo(Money.parse(amount)) == 0);
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static CurrentUser staff(UserRole role) {
        return new CurrentUser(UUID.fromString("4d000000-0000-4000-8000-000000000004"), UUID.randomUUID(),
                new UserProfile("staff", "01700000000", null, role), Set.of(role), Set.of("ROLE_" + role.name()));
    }
}
