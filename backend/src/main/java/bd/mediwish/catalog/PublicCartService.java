package bd.mediwish.catalog;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The stateless guest cart quote (Ticket 23): prices a submitted list from {@link CurrentPrices} in one read-only
 * snapshot and stores nothing. Unknown, inactive and unpriced Products take the same path to an UNAVAILABLE line.
 * Never logs the cart. Public for the account cart (Ticket 24), which prices its stored lines through the same quote.
 */
@Service
public class PublicCartService {
    private final ProductRepository products;
    private final ProductImageRepository images;
    private final CurrentPrices currentPrices;
    private final DiscountCalendar calendar;

    PublicCartService(ProductRepository products, ProductImageRepository images, CurrentPrices currentPrices,
            DiscountCalendar calendar) {
        this.products = products;
        this.images = images;
        this.currentPrices = currentPrices;
        this.calendar = calendar;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PublicCartQuote quote(List<PublicCartRequests.Line> lines) {
        LocalDate today = calendar.today();
        if (lines.isEmpty()) return new PublicCartQuote(List.of(), PublicCartViews.summary(List.of()), today);

        // The same listing rule as findListedById; CurrentPrices drops unpriced but not inactive Products.
        List<Product> listed = products.findWithCategoryByIdIn(lines.stream().map(PublicCartRequests.Line::productId)
                .toList()).stream().filter(product -> product.active() && product.sellingPrice() != null).toList();
        Map<UUID, EffectivePrice> prices = currentPrices.forProducts(listed, today);
        Map<UUID, ProductImage> mainImages = new HashMap<>();
        if (!listed.isEmpty()) {
            images.findMainImages(listed.stream().map(Product::id).toList())
                    .forEach(image -> mainImages.put(image.productId(), image));
        }
        Map<UUID, Product> byId = new HashMap<>();
        listed.forEach(product -> byId.put(product.id(), product));

        List<PublicCartLine> quoted = lines.stream().map(line -> {
            Product product = byId.get(line.productId());
            EffectivePrice price = product == null ? null : prices.get(product.id());
            PublicProductCard card = product == null ? null
                    : PublicCatalogService.card(product, mainImages.get(product.id()), price);
            return card == null ? PublicCartViews.unavailable(line) : PublicCartViews.line(line, card, price);
        }).toList();
        return new PublicCartQuote(quoted, PublicCartViews.summary(quoted), today);
    }
}
