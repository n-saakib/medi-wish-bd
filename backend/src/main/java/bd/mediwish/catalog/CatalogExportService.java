package bd.mediwish.catalog;

import jakarta.persistence.EntityManager;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

/** Writes every Product matching the staff list filters to a temporary file, in batches with flat memory use. */
@Service
class CatalogExportService {
    static final int BATCH = 500;
    private final ProductRepository products;
    private final EntityManager entityManager;
    private final DiscountCalendar calendar;

    CatalogExportService(ProductRepository products, EntityManager entityManager, DiscountCalendar calendar) {
        this.products = products;
        this.entityManager = entityManager;
        this.calendar = calendar;
    }

    /** One read-only snapshot; the caller sends and then deletes the returned file. Inputs are already validated. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    Path export(CatalogExportFormat format, String query, UUID categoryId, ProductStatus status,
                boolean reviewRequired) {
        Path file;
        try {
            file = Files.createTempFile("medi-wish-catalog-", "." + format.extension());
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
        try (var out = Files.newOutputStream(file); var sink = CatalogExportSink.open(format, out)) {
            sink.row(CatalogExportRows.HEADERS);
            String pattern = ProductService.searchPattern(query);
            for (int page = 0; ; page++) {
                var found = products.search(pattern, categoryId, status == null ? null : status.name(),
                        reviewRequired ? true : null, PageRequest.of(page, BATCH));
                for (Product product : found.getContent()) sink.row(CatalogExportRows.row(product));
                entityManager.clear();
                if (!found.hasNext()) break;
            }
        } catch (IOException | RuntimeException exception) {
            delete(file);
            if (exception instanceof IOException io) throw new UncheckedIOException(io);
            throw (RuntimeException) exception;
        }
        return file;
    }

    String fileName(CatalogExportFormat format) {
        return "medi-wish-catalog-" + calendar.today().format(DateTimeFormatter.BASIC_ISO_DATE)
                + "." + format.extension();
    }

    private static void delete(Path file) {
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // The original failure is the one reported.
        }
    }
}
