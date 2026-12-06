package bd.mediwish.order;

import bd.mediwish.catalog.EffectivePrice;
import bd.mediwish.catalog.Money;
import bd.mediwish.catalog.Product;
import bd.mediwish.catalog.PublicCartRequests;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Pure Order pricing from one pricing snapshot: the listed Products, their {@link EffectivePrice}s and the Delivery Fee
 * become line snapshots and totals. Line totals and the saving follow the cart summary rules; any unlisted or unpriced
 * line, or a total other than the one the shopper reviewed, is {@link CheckoutChangedException}.
 */
final class CheckoutPricing {
    private CheckoutPricing() {}

    /** One Order line: the item reference and every value copied from the Product and its effective price. */
    record LineSnapshot(CatalogItemRef item, String name, String genericName, String saleUnit,
                        boolean requireValidation, int quantity, BigDecimal sellingPrice, BigDecimal mrp,
                        BigDecimal unitPrice, BigDecimal unitSaving, UUID discountId, String discountTargetType,
                        String discountKind, BigDecimal discountValue, BigDecimal lineTotal) {}

    record PricedOrder(List<LineSnapshot> lines, BigDecimal items, BigDecimal saving, BigDecimal deliveryFee,
                       BigDecimal total, LocalDate pricedOn) {}

    /**
     * @param listed the requested Products found; an inactive one is refused
     * @param prices effective prices from the same snapshot; a Product without one (unpriced) is refused
     */
    static PricedOrder price(List<PublicCartRequests.Line> lines, Collection<Product> listed,
                             Map<UUID, EffectivePrice> prices, BigDecimal deliveryFee, BigDecimal expectedTotal) {
        Map<UUID, Product> products = listed.stream().collect(Collectors.toMap(Product::id, Function.identity()));
        var snapshots = new ArrayList<LineSnapshot>(lines.size());
        BigDecimal items = BigDecimal.ZERO.setScale(2);
        BigDecimal saving = BigDecimal.ZERO.setScale(2);
        LocalDate pricedOn = null;
        for (PublicCartRequests.Line line : lines) {
            Product product = products.get(line.productId());
            EffectivePrice price = prices.get(line.productId());
            if (product == null || !product.active() || price == null) throw new CheckoutChangedException();
            BigDecimal quantity = BigDecimal.valueOf(line.quantity());
            BigDecimal lineTotal = price.price().value().multiply(quantity);
            items = items.add(lineTotal);
            saving = saving.add(price.saving().multiply(quantity));
            pricedOn = price.pricedOn();
            var fields = product.fields();
            snapshots.add(new LineSnapshot(CatalogItemRef.product(product.id()), fields.name(), fields.genericName(),
                    fields.saleUnit(), product.requireValidation(), line.quantity(), price.sellingPrice().value(),
                    value(price.mrp()), price.price().value(), price.saving(), price.discountId(),
                    price.discountTarget() == null ? null : price.discountTarget().name(),
                    price.discountKind() == null ? null : price.discountKind().name(), price.discountValue(), lineTotal));
        }
        BigDecimal fee = deliveryFee.setScale(2);
        BigDecimal total = items.add(fee);
        if (total.compareTo(expectedTotal) != 0) throw new CheckoutChangedException();
        return new PricedOrder(List.copyOf(snapshots), items, saving, fee, total, pricedOn);
    }

    private static BigDecimal value(Money money) {
        return money == null ? null : money.value();
    }
}
