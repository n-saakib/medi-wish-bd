package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.order.OrderHistoryViews.money;

/**
 * Ticket 44 staff guest-Order search result: one row per Order, read only from {@code orders}. It never holds the
 * guest credentials, the placement identity, a customer or an address; the contents come from the Ticket 34 detail.
 */
final class GuestOrderSearchViews {
    private GuestOrderSearchViews() {}

    record Page(List<Item> items, int page, int size, long totalItems) {}

    record Item(UUID id, String trackingNumber, String placedAt, String recipientName, String mobile, String status,
                String total) {
        static Item of(UUID id, String trackingNumber, Instant placedAt, String recipientName, String mobile,
                       String status, BigDecimal total) {
            return new Item(id, trackingNumber, placedAt.toString(), recipientName, mobile, status, money(total));
        }
    }
}
