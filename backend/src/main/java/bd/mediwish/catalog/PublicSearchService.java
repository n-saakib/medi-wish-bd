package bd.mediwish.catalog;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * The search-service boundary (ADR-0017): ranks and filters listed Products in PostgreSQL with {@code pg_trgm}, then
 * builds the Ticket 17 cards with one Product, one main-image and one Discount batch. Never logs the query.
 */
@Service
class PublicSearchService {
    private final ProductRepository products;
    private final ProductImageRepository images;
    private final CurrentPrices currentPrices;
    private final DiscountCalendar calendar;

    PublicSearchService(ProductRepository products, ProductImageRepository images, CurrentPrices currentPrices,
            DiscountCalendar calendar) {
        this.products = products;
        this.images = images;
        this.currentPrices = currentPrices;
        this.calendar = calendar;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    PublicSearchPage search(PublicSearchRequests.Search request) {
        int size = PublicCatalogService.PAGE_SIZE;
        String category = request.categoryId() == null ? null : request.categoryId().toString();
        LocalDate today = calendar.today();
        long total = products.countSearchListed(request.q(), request.prefix(), request.contains(), request.fuzzy(),
                request.searchDescription(), PublicSearchRequests.SIMILARITY_THRESHOLD, category,
                request.price().min, request.price().max, today);
        int offset = request.page() * size;
        if (offset >= total) return new PublicSearchPage(List.of(), request.page(), size, total);

        List<UUID> ids = products.searchListedIds(request.q(), request.prefix(), request.contains(), request.fuzzy(),
                request.searchDescription(), PublicSearchRequests.SIMILARITY_THRESHOLD, category,
                request.price().min, request.price().max, today, request.sort().name(), size, offset);
        if (ids.isEmpty()) return new PublicSearchPage(List.of(), request.page(), size, total);

        Map<UUID, Product> byId = new HashMap<>();
        products.findWithCategoryByIdIn(ids).forEach(product -> byId.put(product.id(), product));
        Map<UUID, ProductImage> mainImages = new HashMap<>();
        images.findMainImages(ids).forEach(image -> mainImages.put(image.productId(), image));
        List<Product> ordered = ids.stream().map(byId::get).filter(Objects::nonNull).toList();
        Map<UUID, EffectivePrice> prices = currentPrices.forProducts(ordered, today);
        List<PublicProductCard> cards = ordered.stream()
                .map(product -> PublicCatalogService.card(product, mainImages.get(product.id()), prices.get(product.id())))
                .filter(Objects::nonNull).toList();
        return new PublicSearchPage(cards, request.page(), size, total);
    }
}
