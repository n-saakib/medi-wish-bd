package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.order.OrderHistoryViews.money;

/**
 * Ticket 34 staff projection of an Order, the same for Admin and Moderator, built only from {@code orders},
 * {@code order_lines}, {@code order_status_changes}, Ticket 37's {@code order_reviews}, Ticket 40's
 * {@code order_assignments} and Ticket 42's {@code cod_collections} (with the actors' and delivery people's usernames).
 * It never holds the customer's user id, username, email or saved addresses, nor a delivery person's id, mobile or
 * profile (D18): the Order type is derived from whether a customer exists. Review and payment are derived: review is
 * {@link ReviewState} from the line snapshot and the recorded decisions (a flagged line alone is {@code PENDING}, never
 * {@code APPROVED}); payment (Ticket 42 C4) is Cash on Delivery with figures derived by
 * {@link CodCollectionRules#figures} from the payable total and the one active collection. Records keep the JSON key
 * order of contract 4.2 and 4.3 (Ticket 42: C4).
 */
final class StaffOrderViews {
    private StaffOrderViews() {}

    record QueuePage(List<QueueItem> items, int page, int size, long totalItems) {}

    record QueueItem(UUID id, String trackingNumber, String placedAt, String orderType, String status, String review,
                     String paymentMethod, String total) {
        static QueueItem of(UUID id, String trackingNumber, Instant placedAt, boolean guest, String status,
                            ReviewState review, String paymentMethod, BigDecimal total) {
            return new QueueItem(id, trackingNumber, placedAt.toString(), typeOf(guest), status, review.name(),
                    paymentMethod, money(total));
        }
    }

    record OrderDetail(UUID id, String trackingNumber, long version, String orderType, String status, String review,
                       Payment payment, String placedAt, List<OrderLine> lines, OrderHistoryViews.Summary summary,
                       OrderHistoryViews.Delivery delivery, List<HistoryEntry> history, List<ReviewEntry> reviews,
                       DeliveryPerson deliveryPerson, List<AssignmentEntry> assignments, GuestAccess guestAccess) {}

    /**
     * Ticket 40 D19: the current assignee's username and whether they can still deliver ({@code DispatchRules.eligible}
     * at read time); {@code null} on the detail until the Order is ready.
     */
    record DeliveryPerson(String username, boolean eligible) {}

    /**
     * Ticket 40: one recorded assignment, oldest first; {@code deliveryPerson} and {@code actor} are usernames,
     * {@code null} once that User is deleted.
     */
    record AssignmentEntry(String deliveryPerson, String at, String actor) {
        static AssignmentEntry of(String deliveryPerson, Instant at, String actor) {
            return new AssignmentEntry(deliveryPerson, at.toString(), actor);
        }
    }

    /** Ticket 40 D17: one eligible delivery person in the staff picker. */
    record DeliveryPersonOption(UUID id, String username) {}

    /** Ticket 40 D17: at most 200 eligible delivery people by username; {@code totalItems} tells if more exist. */
    record DeliveryPeople(List<DeliveryPersonOption> items, long totalItems) {}

    /** Ticket 45: a guest Order's current credential version, the regeneration command's expected version. */
    record GuestAccess(int credentialVersion) {}

    /**
     * Payment progress is separate from fulfillment (Ticket 42 C4, D12): {@code payable} is the Order total
     * ({@code original_total}, D11), {@code state}, {@code collected} and {@code excess} follow the one active entry of
     * {@code collections} (oldest first, voided ones kept as evidence). The text form holds no amount (D18).
     */
    record Payment(String method, String state, String payable, String collected, String excess,
                   List<CollectionEntry> collections) {
        static Payment of(String method, BigDecimal payable, List<CollectionEntry> collections) {
            BigDecimal active = collections.stream().filter(entry -> entry.voidedAt() == null)
                    .map(entry -> new BigDecimal(entry.amount())).findFirst().orElse(null);
            var figures = CodCollectionRules.figures(payable, active);
            return new Payment(method, figures.state(), money(payable), money(figures.collected()),
                    money(figures.excess()), List.copyOf(collections));
        }

        @Override
        public String toString() {
            return "Payment[method=" + method + ", state=" + state + "]";
        }
    }

    /**
     * Ticket 42: one recorded COD collection, oldest first; {@code actor} and {@code voidedBy} are usernames,
     * {@code null} once that User is deleted; the void columns are {@code null} while it is active. The text form
     * holds no amount, note or reason (D18).
     */
    record CollectionEntry(String amount, String collectedAt, String recordedAt, String actor, String note,
                           String voidedAt, String voidedBy, String voidReason) {
        static CollectionEntry of(BigDecimal amount, Instant collectedAt, Instant recordedAt, String actor, String note,
                                  Instant voidedAt, String voidedBy, String voidReason) {
            return new CollectionEntry(money(amount), collectedAt.toString(), recordedAt.toString(), actor, note,
                    voidedAt == null ? null : voidedAt.toString(), voidedBy, voidReason);
        }

        @Override
        public String toString() {
            return "CollectionEntry[collectedAt=" + collectedAt + ", voided=" + (voidedAt != null) + "]";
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

    /**
     * {@code actor} is the staff (or, Ticket 40/41, the delivery person's) username, or {@code null} for the placement and
     * for a deleted actor; {@code note} (Ticket 41 D11) is the failure note of a {@code FAILED_DELIVERY} entry or
     * (Ticket 38 D17) the reason of a staff support {@code CANCELLED} entry, else {@code null}. {@code byCustomer}
     * (Ticket 38) is true only on a self-service {@code CANCELLED} entry, whose actor and note are then {@code null}. The
     * text form leaves the note out (D24).
     */
    record HistoryEntry(String status, String at, String actor, String note, boolean byCustomer) {
        static HistoryEntry of(String status, Instant at, String actor, String note, boolean byCustomer) {
            return new HistoryEntry(status, at.toString(), actor, note, byCustomer);
        }

        @Override
        public String toString() {
            return "HistoryEntry[status=" + status + ", at=" + at + "]";
        }
    }

    /**
     * Ticket 37: one recorded decision ({@code APPROVED} or {@code REJECTED}) and the contents revision it covers;
     * {@code reason} only for a rejection, {@code actor} {@code null} for a deleted actor. The text form leaves the
     * reason out.
     */
    record ReviewEntry(String decision, int contentsRevision, String at, String actor, String reason) {
        static ReviewEntry of(String decision, int contentsRevision, Instant at, String actor, String reason) {
            return new ReviewEntry(decision, contentsRevision, at.toString(), actor, reason);
        }

        @Override
        public String toString() {
            return "ReviewEntry[decision=" + decision + ", contentsRevision=" + contentsRevision + ", at=" + at + "]";
        }
    }

    /**
     * The stored Order columns the detail shows, before its lines, status changes, reviews and assignments are added;
     * {@code deliveryPerson} is {@code null} until the Order is ready.
     */
    record Header(UUID id, String trackingNumber, long version, boolean guest, String status, String paymentMethod,
                  Instant placedAt, OrderHistoryViews.Summary summary, OrderHistoryViews.Delivery delivery,
                  int guestCredentialVersion, int contentsRevision, DeliveryPerson deliveryPerson) {}

    /**
     * The detail: review derived from the lines and the recorded decisions for the header's contents revision, history
     * as the placement followed by the stored status changes in order, the decisions, assignments and (Ticket 42)
     * collections oldest first, the payment figures from the header's total and the active collection, and
     * {@code guestAccess} only for a guest Order ({@code null} for an account Order).
     */
    static OrderDetail detail(Header header, List<OrderLine> lines, List<HistoryEntry> changes,
                              List<ReviewEntry> reviews, List<AssignmentEntry> assignments,
                              List<CollectionEntry> collections) {
        var history = new ArrayList<HistoryEntry>(changes.size() + 1);
        history.add(HistoryEntry.of("PLACED", header.placedAt(), null, null, false));
        history.addAll(changes);
        var review = ReviewState.of(lines.stream().anyMatch(OrderLine::requiresReview),
                reviews.stream().anyMatch(entry -> ReviewState.REJECTED.name().equals(entry.decision())),
                reviews.stream().anyMatch(entry -> ReviewState.APPROVED.name().equals(entry.decision())
                        && entry.contentsRevision() == header.contentsRevision()));
        return new OrderDetail(header.id(), header.trackingNumber(), header.version(), typeOf(header.guest()),
                header.status(), review.name(),
                Payment.of(header.paymentMethod(), new BigDecimal(header.summary().total()), collections),
                header.placedAt().toString(),
                List.copyOf(lines), header.summary(), header.delivery(), List.copyOf(history), List.copyOf(reviews),
                header.deliveryPerson(), List.copyOf(assignments),
                header.guest() ? new GuestAccess(header.guestCredentialVersion()) : null);
    }

    private static String typeOf(boolean guest) {
        return guest ? "GUEST" : "ACCOUNT";
    }
}
