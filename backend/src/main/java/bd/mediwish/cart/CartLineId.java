package bd.mediwish.cart;

import java.io.Serializable;
import java.util.Objects;
import java.util.UUID;

/** The {@code cart_lines} primary key {@code (user_id, product_id)}: one line per Product in a User's cart. */
final class CartLineId implements Serializable {
    private UUID userId;
    private UUID productId;

    CartLineId() {}

    CartLineId(UUID userId, UUID productId) {
        this.userId = userId;
        this.productId = productId;
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof CartLineId id && Objects.equals(userId, id.userId)
                && Objects.equals(productId, id.productId);
    }

    @Override
    public int hashCode() { return Objects.hash(userId, productId); }
}
