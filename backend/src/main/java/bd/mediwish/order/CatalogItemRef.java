package bd.mediwish.order;

import java.util.UUID;

/** A generic reference from an Order line to the ordered catalog item; only {@link CheckoutPricing} creates them. */
record CatalogItemRef(CatalogItemType type, UUID id) {
    static CatalogItemRef product(UUID productId) {
        return new CatalogItemRef(CatalogItemType.PRODUCT, productId);
    }
}
