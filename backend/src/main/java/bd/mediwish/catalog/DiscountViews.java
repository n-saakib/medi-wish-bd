package bd.mediwish.catalog;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

record DiscountView(UUID id, DiscountTargetType targetType, UUID targetId, String targetName, Long productCount,
        DiscountKind kind, String value, LocalDate startsOn, LocalDate endsOn, DiscountStatus status, long version,
        Instant updatedAt, String updatedByUsername) {
}

record DiscountCounts(long active, long scheduled) {
}

record DiscountPage(List<DiscountView> items, int page, int size, long totalItems, DiscountCounts counts) {
}

record AppliedDiscount(UUID id, DiscountTargetType targetType, String targetName, DiscountKind kind, String value,
        String saving) {

    /**
     * The applied Discount of a priced Product as the staff routes and the catalog export show it, or null when the
     * Product is unpriced or no Discount applies. A percentage has no trailing zeros; a flat value is money.
     */
    static AppliedDiscount of(EffectivePrice price, Product product) {
        if (price == null || price.discountId() == null) return null;
        String name = price.discountTarget() == DiscountTargetType.PRODUCT
                ? product.fields().name() : product.category().name();
        return new AppliedDiscount(price.discountId(), price.discountTarget(), name,
                price.discountKind(), value(price), price.saving().toPlainString());
    }

    /** A discounted price's Discount value as shown: a percentage without trailing zeros, a flat value as money. */
    static String value(EffectivePrice price) {
        return price.discountKind() == DiscountKind.PERCENTAGE
                ? price.discountValue().stripTrailingZeros().toPlainString()
                : Money.parse(price.discountValue().toPlainString()).toString();
    }
}
