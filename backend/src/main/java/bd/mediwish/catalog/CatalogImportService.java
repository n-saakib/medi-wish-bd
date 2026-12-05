package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.catalog.CatalogImportRules.Outcome;
import bd.mediwish.catalog.CatalogImportRules.RowInput;
import bd.mediwish.catalog.CatalogImportRules.RowOutcome;
import jakarta.persistence.EntityManager;
import jakarta.persistence.FlushModeType;
import org.slf4j.MDC;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;

/**
 * Previews and applies a catalog import file. Apply runs in one transaction: it claims the import id, locks the
 * update rows' Products, evaluates every row and, only when no row has a problem, runs each row through the
 * {@link ProductService} import commands, which share the single-edit rules, so permissions, version checks and
 * Change history are the same; they return only the id and version instead of the full Product view.
 */
@Service
class CatalogImportService {
    static final int MAX_PROBLEMS = 100;
    private final ProductService service;
    private final ProductRepository products;
    private final CategoryRepository categories;
    private final CatalogImportRepository imports;
    private final Clock clock;
    private final TransactionTemplate transaction;
    private final TransactionTemplate read;
    private final EntityManager entities;
    private final CurrentPrices prices;
    private final DiscountCalendar calendar;

    CatalogImportService(ProductService service, ProductRepository products, CategoryRepository categories,
                         CatalogImportRepository imports, Clock clock, PlatformTransactionManager manager,
                         EntityManager entities, CurrentPrices prices, DiscountCalendar calendar) {
        this.service = service;
        this.products = products;
        this.categories = categories;
        this.imports = imports;
        this.clock = clock;
        transaction = new TransactionTemplate(manager);
        read = new TransactionTemplate(manager);
        read.setReadOnly(true);
        // One snapshot: the preview's derived count compares Products and Discounts read at the same moment.
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.entities = entities;
        this.prices = prices;
        this.calendar = calendar;
    }

    CatalogImportReport preview(byte[] bytes, String filename, CurrentUser current) {
        CatalogAuthorization.require(current, CatalogArea.CATALOG);
        var rows = CatalogImportRules.parse(read(bytes, filename), csv(filename));
        boolean admin = admin(current);
        return read.execute(status -> {
            var stored = new HashMap<UUID, Product>();
            for (var product : products.findAllById(updateIds(rows))) stored.put(product.id(), product);
            return evaluate(rows, stored, admin).report(false);
        });
    }

    CatalogImportReport apply(UUID id, byte[] bytes, String filename, CurrentUser current) {
        CatalogAuthorization.require(current, CatalogArea.CATALOG);
        var rows = CatalogImportRules.parse(read(bytes, filename), csv(filename));
        boolean admin = admin(current);
        String sha256 = sha256(bytes);
        return transaction.execute(status -> {
            var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
            if (imports.insertIfAbsent(id, sha256, current.userId(), now, MDC.get("requestId")) == 0) {
                var stored = imports.findById(id).orElseThrow(IdConflictException::new);
                if (!stored.fileSha256().equals(sha256)) throw new IdConflictException();
                return new CatalogImportReport(true,
                        stored.createdCount() + stored.updatedCount() + stored.unchangedCount(),
                        stored.createdCount(), stored.updatedCount(), stored.unchangedCount(),
                        stored.priceCellsIgnored(), stored.derivedCellsIgnored(), 0, List.of());
            }
            if (imports.existsCreatingImport(sha256)) throw new ImportAlreadyAppliedException();
            // Lock first, in ascending id order: these are the first loads of the Products in this transaction.
            // Nothing is dirty while locking, so each lock query skips the automatic flush that would re-check
            // every Product locked before it.
            var locked = new HashMap<UUID, Product>();
            entities.setFlushMode(FlushModeType.COMMIT);
            try {
                for (UUID productId : updateIds(rows)) {
                    products.findByIdForUpdate(productId).ifPresent(product -> locked.put(productId, product));
                }
            } finally {
                entities.setFlushMode(FlushModeType.AUTO);
            }
            var evaluation = evaluate(rows, locked, admin);
            if (evaluation.problemRows() > 0) {
                status.setRollbackOnly();
                return evaluation.report(false);
            }
            // The row locks stay with the transaction. Detaching the evaluated Products, and each row's entities
            // once its commands have flushed, keeps every later flush from re-checking all earlier rows (V-5).
            release();
            evaluation.outcomes().stream().filter(outcome -> outcome.outcome() == Outcome.UPDATE)
                    .sorted(java.util.Comparator.comparing(RowOutcome::id))
                    .forEach(outcome -> { update(outcome, current); release(); });
            evaluation.outcomes().stream().filter(outcome -> outcome.outcome() == Outcome.CREATE)
                    .forEach(outcome -> { create(outcome, current); release(); });
            imports.complete(id, evaluation.created(), evaluation.updated(), evaluation.unchanged(),
                    evaluation.priceCellsIgnored(), evaluation.derivedCellsIgnored());
            return evaluation.report(true);
        });
    }

    /** Writes pending changes and empties the persistence context; later commands reload under their own lock. */
    private void release() {
        entities.flush();
        entities.clear();
    }

    private void update(RowOutcome row, CurrentUser current) {
        long version = row.version();
        if (row.pricing()) {
            version = service.updatePricingForImport(row.id(), row.price(), row.mrp(), version, current).version();
        }
        service.updateCatalogForImport(row.id(), row.fields(), version, current);
    }

    private void create(RowOutcome row, CurrentUser current) {
        var fields = row.fields();
        var inactive = new ProductRules.CatalogFields(fields.name(), fields.brandName(), fields.genericName(),
                fields.manufacturer(), fields.dosageForm(), fields.saleUnit(), fields.description(),
                fields.categoryId(), fields.requireValidation(), false);
        var product = service.createForImport(UUID.randomUUID(), row.kind(), inactive, current).value();
        if (row.pricing()) {
            product = service.updatePricingForImport(product.id(), row.price(), row.mrp(), product.version(), current);
        }
        if (fields.active()) service.updateCatalogForImport(product.id(), fields, product.version(), current);
    }

    private Evaluation evaluate(List<RowInput> rows, Map<UUID, Product> stored, boolean admin) {
        var activeCategories = new HashMap<String, UUID>();
        for (var category : categories.findPage(false, Pageable.unpaged()).getContent()) {
            activeCategories.put(category.name().toLowerCase(Locale.ROOT), category.id());
        }
        // Today's derived values of the stored Products, before this import writes anything: an edited derived cell
        // is one that differs from them. No query when no stored Product is priced.
        var current = prices.forProducts(stored.values(), calendar.today());
        var earlierIds = new HashSet<UUID>();
        var outcomes = new ArrayList<RowOutcome>(rows.size());
        int derivedChanged = 0;
        for (var row : rows) {
            UUID id = productId(row);
            Product product = id == null ? null : stored.get(id);
            var outcome = CatalogImportRules.evaluate(row, product, activeCategories, admin, earlierIds);
            if (id != null) earlierIds.add(id);
            outcomes.add(outcome);
            // A row naming no stored Product expects five empty cells, as for an unpriced one.
            var expected = CatalogExportRows.derived(product == null ? null : current.get(product.id()));
            if (CatalogImportRules.derivedChanged(row, expected)) derivedChanged++;
        }
        return new Evaluation(rows.size(), outcomes, derivedChanged);
    }

    private record Evaluation(int rows, List<RowOutcome> outcomes, int derivedCellsIgnored) {
        int count(Outcome kind) { return (int) outcomes.stream().filter(o -> o.outcome() == kind).count(); }
        int created() { return count(Outcome.CREATE); }
        int updated() { return count(Outcome.UPDATE); }
        int unchanged() { return count(Outcome.UNCHANGED); }
        int problemRows() { return count(Outcome.PROBLEM); }
        int priceCellsIgnored() { return (int) outcomes.stream().filter(RowOutcome::priceCellIgnored).count(); }

        CatalogImportReport report(boolean applied) {
            var problems = outcomes.stream().flatMap(o -> o.problems().stream()).limit(MAX_PROBLEMS).toList();
            return new CatalogImportReport(applied, rows, created(), updated(), unchanged(), priceCellsIgnored(),
                    derivedCellsIgnored, problemRows(), problems);
        }
    }

    /** The distinct, well-formed ids of the update rows, in ascending order (the lock order). */
    private static TreeSet<UUID> updateIds(List<RowInput> rows) {
        var ids = new TreeSet<UUID>();
        for (var row : rows) {
            UUID id = productId(row);
            if (id != null) ids.add(id);
        }
        return ids;
    }

    private static UUID productId(RowInput row) {
        var cell = row.cell(CatalogImportRules.ID);
        return cell.blank() ? null : CatalogImportRules.productId(cell.text());
    }

    private static ImportSheet read(byte[] bytes, String filename) {
        if (bytes == null || bytes.length == 0 || filename == null) throw new InvalidImportFileException();
        String lower = filename.toLowerCase(Locale.ROOT);
        Function<byte[], ImportSheet> reader = lower.endsWith(".xlsx") ? XlsxSheetReader::read
                : lower.endsWith(".csv") ? CsvSheetReader::read : null;
        if (reader == null) throw new InvalidImportFileException();
        return reader.apply(bytes);
    }

    /** Whether {@link #read} chose the CSV reader; only a CSV carries the export's formula guard. */
    private static boolean csv(String filename) {
        return filename.toLowerCase(Locale.ROOT).endsWith(".csv");
    }

    private static boolean admin(CurrentUser current) {
        return ProductRules.canEdit(CatalogAuthorization.effectiveRole(current), CatalogArea.PRICING);
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }
}
