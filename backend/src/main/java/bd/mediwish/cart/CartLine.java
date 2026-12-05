package bd.mediwish.cart;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * One line of a User's account cart ({@code cart_lines}): a Product, its quantity, its place in the cart and the unit
 * price last acknowledged as seen ({@code null} until the browser acknowledges a price). New lines are written with
 * {@link CartLineRepository#insertLine}; loaded lines change through {@link #changeQuantity} and {@link #seePrice}.
 */
@Entity
@Table(name = "cart_lines")
@IdClass(CartLineId.class)
class CartLine {
    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;
    @Id
    @Column(name = "product_id", nullable = false, updatable = false)
    private UUID productId;
    @Column(nullable = false)
    private int quantity;
    @Column(nullable = false, updatable = false)
    private int position;
    @Column(name = "seen_price", precision = 9, scale = 2)
    private BigDecimal seenPrice;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected CartLine() {}

    CartLine(UUID userId, UUID productId, int quantity, int position, Instant now) {
        this.userId = userId;
        this.productId = productId;
        this.quantity = quantity;
        this.position = position;
        this.createdAt = now;
        this.updatedAt = now;
    }

    UUID userId() { return userId; }
    UUID productId() { return productId; }
    int quantity() { return quantity; }
    int position() { return position; }
    BigDecimal seenPrice() { return seenPrice; }
    Instant updatedAt() { return updatedAt; }

    /** Sets an absolute quantity (1–99, checked by the request and the table); order and seen price are kept. */
    void changeQuantity(int quantity, Instant now) {
        if (this.quantity == quantity) return;
        this.quantity = quantity;
        this.updatedAt = now;
    }

    /** Records the server's current unit price as the one the Customer has seen. */
    void seePrice(BigDecimal price, Instant now) {
        if (seenPrice != null && seenPrice.compareTo(price) == 0) return;
        this.seenPrice = price;
        this.updatedAt = now;
    }
}
