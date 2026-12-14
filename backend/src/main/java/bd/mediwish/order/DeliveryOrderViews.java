package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.order.OrderHistoryViews.money;

/**
 * Ticket 40 delivery projection (implementation plan D14, OD9, OD10): only what a delivery person needs to hand the
 * parcel over. It never holds the customer's id, username, email or saved addresses, prices per line, generic names,
 * review state or reason, history or any other assignee; a pending review shows only as {@code pickupAllowed: false}.
 * {@code cashToCollect} is the Order total (release 1 is COD only). The text forms leave recipient data and contents
 * out. Records keep the JSON key order of contract 4.4. Ticket 41 (D13, OD9) adds {@code previousAttempt}: the time and
 * note of the Order's latest failed attempt, whoever recorded it, or {@code null}; outcome answers may carry
 * {@code DELIVERED} or {@code FAILED_DELIVERY}. The note never appears in a text form (D24). Ticket 43 (D11) adds
 * {@code cancellationRequested}: true only while the Order is Out with a Cancellation Request, so the delivery person
 * learns to wait for support; the request's reason, note and actor are never shown.
 */
final class DeliveryOrderViews {
    private DeliveryOrderViews() {}

    record Page(List<Item> items, int page, int size, long totalItems) {}

    record Item(UUID id, String trackingNumber, long version, String status, boolean pickupAllowed,
                String recipientName, String mobile, String addressLine, String city, List<Line> lines,
                String cashToCollect, Attempt previousAttempt, boolean cancellationRequested) {
        @Override
        public String toString() {
            return "Item[id=" + id + ", version=" + version + ", status=" + status + ", pickupAllowed="
                    + pickupAllowed + "]";
        }
    }

    /** One line of the contents: name, sale unit and quantity only. */
    record Line(String name, String saleUnit, int quantity) {
        @Override
        public String toString() {
            return "Line[]";
        }
    }

    /** Ticket 41: the latest failed attempt, its time (ISO-8601 UTC) and note; the text form leaves the note out. */
    record Attempt(String at, String note) {
        static Attempt of(Instant at, String note) {
            return new Attempt(at.toString(), note);
        }

        @Override
        public String toString() {
            return "Attempt[at=" + at + "]";
        }
    }

    /** The stored Order columns of one item before its lines are added. */
    record Header(UUID id, String trackingNumber, long version, String status, ReviewState review,
                  String recipientName, String mobile, String addressLine, String city, BigDecimal total,
                  Attempt previousAttempt, boolean cancellationRequested) {
        @Override
        public String toString() {
            return "Header[id=" + id + ", version=" + version + ", status=" + status + "]";
        }
    }

    /** {@code pickupAllowed} only while Ready and when review permits dispatch (D14, OD10). */
    static Item item(Header header, List<Line> lines) {
        return new Item(header.id(), header.trackingNumber(), header.version(), header.status(),
                DispatchRules.pickupAllowed(header.status(), header.review()), header.recipientName(),
                header.mobile(), header.addressLine(), header.city(), List.copyOf(lines), money(header.total()),
                header.previousAttempt(), header.cancellationRequested());
    }
}
