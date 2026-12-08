package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.order.OrderHistoryViews.money;

/**
 * Ticket 34 staff projection of an Order, the same for Admin and Moderator, built only from {@code orders},
 * {@code order_lines} and {@code order_status_changes} (with the actor's username). It never holds the customer's user
 * id, username, email or saved addresses: the Order type is derived from whether a customer exists. Review and payment
 * are derived: review is {@code PENDING} when any line requires review, payment is Cash on Delivery not yet collected.
 * Records keep the JSON key order of contract 4.2 and 4.3.
 */
final class StaffOrderViews {
    private StaffOrderViews() {}

    record QueuePage(List<QueueItem> items, int page, int size, long totalItems) {}

    record QueueItem(UUID id, String trackingNumber, String placedAt, String orderType, String status, String review,
                     String paymentMethod, String total) {
        static QueueItem of(UUID id, String trackingNumber, Instant placedAt, boolean guest, String status,
                            boolean reviewRequired, String paymentMethod, BigDecimal total) {
            return new QueueItem(id, trackingNumber, placedAt.toString(), typeOf(guest), status,
                    reviewOf(reviewRequired), paymentMethod, money(total));
        }
    }

    record OrderDetail(UUID id, String trackingNumber, long version, String orderType, String status, String review,
                       Payment payment, String placedAt, List<OrderLine> lines, OrderHistoryViews.Summary summary,
                       OrderHistoryViews.Delivery delivery, List<HistoryEntry> history, GuestAccess guestAccess) {}

    /** Ticket 45: a guest Order's current credential version, the regeneration command's expected version. */
    record GuestAccess(int credentialVersion) {}

    /** Payment progress is separate from fulfillment; until Ticket 42 records collection, COD stays uncollected. */
    record Payment(String method, String state) {
        static Payment of(String method) {
            return new Payment(method, "NOT_COLLECTED");
        }
    }

    /** {@code genericName} and {@code requiresReview} are review inputs, shown to staff only. */
    record OrderLine(String name, String genericName, String saleUnit, int quantity, String unitPrice, String lineTotal,
                     boolean requiresReview) {
        static OrderLine of(String name, String genericName, String saleUnit, int quantity, BigDecimal unitPrice,
                            BigDecimal lineTotal, boolean requiresReview) {
            return new OrderLine(name, genericName, saleUnit, quantity, money(unitPrice), money(lineTotal),
                    requiresReview);
        }
    }

    /** {@code actor} is the staff username, or {@code null} for the placement and for a deleted actor. */
    record HistoryEntry(String status, String at, String actor) {
        static HistoryEntry of(String status, Instant at, String actor) {
            return new HistoryEntry(status, at.toString(), actor);
        }
    }

    /** The stored Order columns the detail shows, before its lines and status changes are added. */
    record Header(UUID id, String trackingNumber, long version, boolean guest, String status, String paymentMethod,
                  Instant placedAt, OrderHistoryViews.Summary summary, OrderHistoryViews.Delivery delivery,
                  int guestCredentialVersion) {}

    /**
     * The detail: review from the lines, history as the placement followed by the stored status changes in order, and
     * {@code guestAccess} only for a guest Order ({@code null} for an account Order).
     */
    static OrderDetail detail(Header header, List<OrderLine> lines, List<HistoryEntry> changes) {
        var history = new ArrayList<HistoryEntry>(changes.size() + 1);
        history.add(HistoryEntry.of("PLACED", header.placedAt(), null));
        history.addAll(changes);
        return new OrderDetail(header.id(), header.trackingNumber(), header.version(), typeOf(header.guest()),
                header.status(), reviewOf(lines.stream().anyMatch(OrderLine::requiresReview)),
                Payment.of(header.paymentMethod()), header.placedAt().toString(), List.copyOf(lines),
                header.summary(), header.delivery(), List.copyOf(history),
                header.guest() ? new GuestAccess(header.guestCredentialVersion()) : null);
    }

    private static String typeOf(boolean guest) {
        return guest ? "GUEST" : "ACCOUNT";
    }

    private static String reviewOf(boolean required) {
        return required ? "PENDING" : "NOT_REQUIRED";
    }
}
