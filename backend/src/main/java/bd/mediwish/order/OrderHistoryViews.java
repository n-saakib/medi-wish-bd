package bd.mediwish.order;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 33 Customer projection of an Order (and Ticket 30's guest view of the same projection), built from the
 * snapshot columns written at placement and, Ticket 39, the latest support-agreed revision's current figures (no note,
 * actor or revision number). Records keep
 * the JSON key order of contract 4.2 and 4.3; money is a 2-decimal string and {@code placedAt} is
 * {@link Instant#toString()}. Ticket 38 adds {@code cancellation} ({@code SELF_SERVICE}, {@code SUPPORT} or
 * {@code NONE}, D3), computed from the current cutoff by the service; no version, reason, actor or cutoff is shown.
 */
final class OrderHistoryViews {
    private OrderHistoryViews() {}

    record OrderPage(List<OrderListItem> items, int page, int size, long totalItems) {}

    record OrderListItem(UUID id, String trackingNumber, String status, String placedAt, String total) {
        static OrderListItem of(UUID id, String trackingNumber, String status, Instant placedAt, BigDecimal total) {
            return new OrderListItem(id, trackingNumber, status, placedAt.toString(), money(total));
        }
    }

    record OrderDetail(UUID id, String trackingNumber, String status, String cancellation, String paymentMethod,
                       String placedAt, List<OrderLine> lines, Summary summary, Delivery delivery) {
        OrderDetail withLines(List<OrderLine> lines) {
            return new OrderDetail(id, trackingNumber, status, cancellation, paymentMethod, placedAt,
                    List.copyOf(lines), summary, delivery);
        }

        /** Ticket 38: the customer's cancellation option for this Order's status under the current cutoff. */
        OrderDetail withCancellation(CancellationRules.Option option) {
            return new OrderDetail(id, trackingNumber, status, option.name(), paymentMethod, placedAt, lines, summary,
                    delivery);
        }
    }

    /** Ticket 30: the guest view of one Order, the same as {@link OrderDetail} without the internal {@code id}. */
    record TrackedOrder(String trackingNumber, String status, String cancellation, String paymentMethod,
                        String placedAt, List<OrderLine> lines, Summary summary, Delivery delivery) {
        static TrackedOrder of(OrderDetail detail) {
            return new TrackedOrder(detail.trackingNumber(), detail.status(), detail.cancellation(),
                    detail.paymentMethod(), detail.placedAt(), detail.lines(), detail.summary(), detail.delivery());
        }
    }

    /** Ticket 30: a guest Order's Argon2 verifier and credential version; its {@code toString()} shows none of them. */
    record GuestCredential(UUID id, String verifier, int version) {
        @Override
        public String toString() {
            return "GuestCredential[redacted]";
        }
    }

    /**
     * Ticket 39: {@code quantity} and {@code lineTotal} are the current figures; {@code originalQuantity} is the
     * accepted one. A removed line stays with quantity 0 and total {@code 0.00}.
     */
    record OrderLine(String name, String saleUnit, int quantity, int originalQuantity, String unitPrice,
                     String lineTotal) {
        static OrderLine of(String name, String saleUnit, int quantity, int originalQuantity, BigDecimal unitPrice,
                            BigDecimal lineTotal) {
            return new OrderLine(name, saleUnit, quantity, originalQuantity, money(unitPrice), money(lineTotal));
        }
    }

    /**
     * Ticket 39: the current totals (the accepted ones until a revision) and, last, the {@code originalTotal} placed;
     * {@code total} is the payable.
     */
    record Summary(String items, String saving, String deliveryFee, String total, String originalTotal) {
        static Summary of(BigDecimal items, BigDecimal saving, BigDecimal deliveryFee, BigDecimal total,
                          BigDecimal originalTotal) {
            return new Summary(money(items), money(saving), money(deliveryFee), money(total), money(originalTotal));
        }
    }

    record Delivery(String recipientName, String mobile, String addressLine, String city) {}

    /** Ticket 38: the locked Order's status and version, for a customer or guest cancellation. */
    record Locked(String status, long version) {}

    static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}
