package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

import static bd.mediwish.order.OrderHistoryViews.money;

/**
 * Ticket 34 staff projection of an Order, the same for Admin and Moderator, built only from {@code orders},
 * {@code order_lines}, Ticket 39's {@code order_revisions} and {@code order_revision_lines},
 * {@code order_status_changes}, Ticket 37's {@code order_reviews}, Ticket 40's {@code order_assignments} and Ticket
 * 42's {@code cod_collections} (with the actors' and delivery people's usernames). The detail never holds the
 * customer's user id (only the unserialized {@link Header} does, for Ticket 35's {@code ownOrder}), username, email or
 * saved addresses, nor a delivery person's id, mobile or profile (D18): the Order type is derived from whether a
 * customer exists. Review and payment are derived: review is {@link ReviewState} from the line snapshot and the
 * recorded decisions (a flagged line alone is {@code PENDING}, never {@code APPROVED}); payment (Ticket 42 C4) is Cash
 * on Delivery with figures derived by {@link CodCollectionRules#figures} from the payable total and the one active
 * collection; Ticket 35 adds the refund requests ({@code refund_requests}, the decider's username) and the refund
 * figures. Ticket 36 adds each completed request's Refund evidence and the real completed total (A5). Ticket 43 adds
 * the Cancellation Request and its coordination notes ({@code cancellation_requests},
 * {@code cancellation_request_notes}, with the actors' usernames) and the queue's {@code cancellationRequested} flag.
 * Records keep the JSON key order of contract 4.2 and 4.3 (Ticket 42: C4; Ticket 35: A7).
 */
final class StaffOrderViews {
    private StaffOrderViews() {}

    record QueuePage(List<QueueItem> items, int page, int size, long totalItems) {}

    /** Ticket 43 D10: {@code cancellationRequested} is true only while the Order is Out or Failed with a request. */
    record QueueItem(UUID id, String trackingNumber, String placedAt, String orderType, String status,
                     boolean cancellationRequested, String review, String paymentMethod, String total) {
        static QueueItem of(UUID id, String trackingNumber, Instant placedAt, boolean guest, String status,
                            boolean cancellationRequested, ReviewState review, String paymentMethod,
                            BigDecimal total) {
            return new QueueItem(id, trackingNumber, placedAt.toString(), typeOf(guest), status,
                    cancellationRequested, review.name(), paymentMethod, money(total));
        }
    }

    /**
     * Ticket 39: {@code revision} is 1 as placed and the latest revision's number after a support-agreed revision;
     * {@code lines} and {@code summary} are the current figures and {@code revisions} the record, oldest first.
     */
    record OrderDetail(UUID id, String trackingNumber, long version, int revision, String orderType, String status,
                       String review, Payment payment, String placedAt, List<OrderLine> lines,
                       OrderHistoryViews.Summary summary, OrderHistoryViews.Delivery delivery,
                       List<HistoryEntry> history, List<Revision> revisions, List<ReviewEntry> reviews,
                       DeliveryPerson deliveryPerson, List<AssignmentEntry> assignments,
                       CancellationRequest cancellationRequest, GuestAccess guestAccess) {}

    /**
     * Ticket 43 D10: the Order's one Cancellation Request, staff only; {@code reason} is {@code CUSTOMER_REQUEST} or
     * {@code STORE_CAUSED}, {@code actor} a username ({@code null} once deleted), {@code outcome} {@code null} while Out
     * or Failed and {@code "DELIVERED"} or {@code "RETURNED"} after (derived from the status, D5) and {@code notes} the
     * coordination notes oldest first. The text form leaves the note and the notes out (D16).
     */
    record CancellationRequest(String reason, String note, String at, String actor, String outcome,
                               List<CoordinationNoteEntry> notes) {
        static CancellationRequest of(String reason, String note, Instant at, String actor, String status) {
            return new CancellationRequest(reason, note, at.toString(), actor, CancellationRules.requestOutcome(status),
                    List.of());
        }

        CancellationRequest withNotes(List<CoordinationNoteEntry> notes) {
            return new CancellationRequest(reason, note, at, actor, outcome, List.copyOf(notes));
        }

        @Override
        public String toString() {
            return "CancellationRequest[reason=" + reason + ", outcome=" + outcome + "]";
        }
    }

    /** Ticket 43 D19: one coordination note; {@code actor} is a username, {@code null} once deleted. No text form note. */
    record CoordinationNoteEntry(String note, String at, String actor) {
        static CoordinationNoteEntry of(String note, Instant at, String actor) {
            return new CoordinationNoteEntry(note, at.toString(), actor);
        }

        @Override
        public String toString() {
            return "CoordinationNoteEntry[at=" + at + "]";
        }
    }

    /**
     * Ticket 39: one support-agreed revision, staff only; {@code actor} is a username, {@code null} once deleted, and
     * {@code changes} lists only the lines lowered by it. The text form leaves the note and the quantities out.
     */
    record Revision(int revision, String at, String actor, String note, List<Change> changes) {
        static Revision of(int revision, Instant at, String actor, String note, List<Change> changes) {
            return new Revision(revision, at.toString(), actor, note, List.copyOf(changes));
        }

        @Override
        public String toString() {
            return "Revision[revision=" + revision + ", at=" + at + "]";
        }
    }

    /**
     * Ticket 39: line number {@code line} went from {@code from} to {@code to} (lower), as the stored snapshot says.
     * The text form holds no quantity (D2).
     */
    record Change(int line, int from, int to) {
        @Override
        public String toString() {
            return "Change[line=" + line + "]";
        }
    }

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
     * Payment progress is separate from fulfillment (Ticket 42 C4, D12): {@code payable} is the Order's current
     * payable total (Ticket 39: the latest revision's, else {@code original_total}, D11), {@code state},
     * {@code collected} and {@code excess} follow the one active entry of {@code collections} (oldest first, voided
     * ones kept as evidence). Ticket 35 (A7) adds {@code refunded}, {@code openRefund} and {@code refundable}
     * ({@link RefundRules#balance}), {@code minApproval} (the D19 floor of the pending request, Ticket 36: the record
     * floor of the approved one, {@code null} without an open one), {@code ownOrder} (the viewer is the Order's
     * customer, OD13) and every refund request oldest first. The text form holds no amount (D18).
     */
    record Payment(String method, String state, String payable, String collected, String excess,
                   List<CollectionEntry> collections, String refunded, String openRefund, String refundable,
                   String minApproval, boolean ownOrder, List<RefundEntry> refunds) {
        /**
         * {@code excessOpened} (D14) is asked only when the pending request is {@code CUSTOMER} and the active
         * collection has an unreturned excess (Ticket 36 D12), so other shapes read nothing more (A7). {@code R} is the
         * sum of the entries' Refunds (D11).
         */
        static Payment of(String method, BigDecimal payable, List<CollectionEntry> collections,
                          List<RefundEntry> refunds, BooleanSupplier excessOpened, boolean ownOrder) {
            BigDecimal active = collections.stream().filter(entry -> entry.voidedAt() == null)
                    .map(entry -> new BigDecimal(entry.amount())).findFirst().orElse(null);
            var figures = CodCollectionRules.figures(payable, active);
            BigDecimal refunded = refunds.stream().map(RefundEntry::refund).filter(Objects::nonNull)
                    .map(record -> new BigDecimal(record.amount())).reduce(new BigDecimal("0.00"), BigDecimal::add);
            BigDecimal unreturned = RefundRules.unreturnedExcess(figures.excess(), refunded);
            var open = refunds.stream().filter(entry -> RefundRules.PENDING.equals(entry.state())
                    || RefundRules.APPROVED.equals(entry.state())).findFirst().orElse(null);
            var balance = open == null ? RefundRules.balance(active, refunded, null, null)
                    : RefundRules.balance(active, refunded, open.state(),
                    new BigDecimal(RefundRules.PENDING.equals(open.state()) ? open.requestedAmount()
                            : open.approvedAmount()));
            String minApproval = null;
            if (open != null) {
                minApproval = money(RefundRules.PENDING.equals(open.state())
                        ? RefundRules.floor(open.source(), unreturned, excessOpened)
                        : RefundRules.recordFloor(unreturned, new BigDecimal(open.approvedAmount())));
            }
            return new Payment(method, figures.state(), money(payable), money(figures.collected()),
                    money(figures.excess()), List.copyOf(collections), money(balance.refunded()),
                    money(balance.openRefund()), money(balance.refundable()), minApproval, ownOrder,
                    List.copyOf(refunds));
        }

        @Override
        public String toString() {
            return "Payment[method=" + method + ", state=" + state + "]";
        }
    }

    /**
     * Ticket 35 (A7): one refund request, oldest first by Order version (D20); {@code decidedBy} is the decider's (or,
     * for {@code WITHDRAWN}, the voider's) username, {@code null} while pending or once that User is deleted.
     * Ticket 36: {@code refund} is the recorded Refund, present exactly when the state is {@code COMPLETED}. The text
     * form holds no amount or reason (D16).
     */
    record RefundEntry(UUID id, String source, String state, String requestedAmount, String customerReason,
                       String requestedAt, String approvedAmount, String decisionReason, String decidedBy,
                       String decidedAt, RefundRecord refund) {
        static RefundEntry of(UUID id, String source, String state, BigDecimal requestedAmount, String customerReason,
                              Instant requestedAt, BigDecimal approvedAmount, String decisionReason, String decidedBy,
                              Instant decidedAt, BigDecimal refundAmount, String refundedOn, String reference,
                              String note, String recordedBy, Instant recordedAt) {
            return new RefundEntry(id, source, state, money(requestedAmount), customerReason, requestedAt.toString(),
                    approvedAmount == null ? null : money(approvedAmount), decisionReason, decidedBy,
                    decidedAt == null ? null : decidedAt.toString(), refundAmount == null ? null
                    : new RefundRecord(money(refundAmount), refundedOn, reference, note, recordedBy,
                    recordedAt.toString()));
        }

        @Override
        public String toString() {
            return "RefundEntry[source=" + source + ", state=" + state + "]";
        }
    }

    /**
     * Ticket 36 (A5): the Refund recorded for a {@code COMPLETED} request. {@code refundedOn} is the money date
     * ({@code YYYY-MM-DD}, Asia/Dhaka), {@code recordedAt} the entry instant, {@code recordedBy} a username
     * ({@code null} once deleted). Staff only; the text form holds none of it (D18).
     */
    record RefundRecord(String amount, String refundedOn, String reference, String note, String recordedBy,
                        String recordedAt) {
        @Override
        public String toString() {
            return "RefundRecord[]";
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

    /**
     * {@code genericName} and {@code requiresReview} are review inputs, shown to staff only. Ticket 39: {@code line} is
     * the placement line number, {@code quantity} and {@code lineTotal} are current, the {@code original} ones
     * accepted.
     */
    record OrderLine(int line, String name, String genericName, String saleUnit, int quantity, int originalQuantity,
                     String unitPrice, String lineTotal, String originalLineTotal, boolean requiresReview) {
        static OrderLine of(int line, String name, String genericName, String saleUnit, int quantity,
                            int originalQuantity, BigDecimal unitPrice, BigDecimal lineTotal,
                            BigDecimal originalLineTotal, boolean requiresReview) {
            return new OrderLine(line, name, genericName, saleUnit, quantity, originalQuantity, money(unitPrice),
                    money(lineTotal), money(originalLineTotal), requiresReview);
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
     * {@code deliveryPerson} is {@code null} until the Order is ready; {@code summary} holds the current figures and
     * {@code revision} (Ticket 39) the latest revision number. Ticket 35: {@code customerUserId} ({@code null} for a
     * guest Order) only decides A7 {@code ownOrder}; it is never serialized and the text form leaves it out. Ticket 43:
     * {@code cancellationRequest} is {@code null} without a request; its notes are added by {@link #withNotes}.
     */
    record Header(UUID id, String trackingNumber, long version, boolean guest, String status, String paymentMethod,
                  Instant placedAt, OrderHistoryViews.Summary summary, OrderHistoryViews.Delivery delivery,
                  int guestCredentialVersion, int contentsRevision, int revision, DeliveryPerson deliveryPerson,
                  UUID customerUserId, CancellationRequest cancellationRequest) {
        /** The same header with the request's coordination notes; only called when there is a request. */
        Header withNotes(List<CoordinationNoteEntry> notes) {
            return new Header(id, trackingNumber, version, guest, status, paymentMethod, placedAt, summary, delivery,
                    guestCredentialVersion, contentsRevision, revision, deliveryPerson, customerUserId,
                    cancellationRequest.withNotes(notes));
        }

        @Override
        public String toString() {
            return "Header[status=" + status + ", version=" + version + "]";
        }
    }

    /**
     * The detail: review derived from the lines and the recorded decisions for the header's contents revision, history
     * as the placement followed by the stored status changes in order, the decisions, assignments and (Ticket 42)
     * collections and (Ticket 39) revisions oldest first, the payment figures from the header's current payable total
     * and the active collection (Ticket 35: with the refund requests, {@link Payment#of}'s {@code excessOpened} and
     * whether {@code viewerId} is the Order's customer), and {@code guestAccess} only for a guest Order ({@code null}
     * for an account Order).
     */
    static OrderDetail detail(Header header, List<OrderLine> lines, List<HistoryEntry> changes,
                              List<ReviewEntry> reviews, List<AssignmentEntry> assignments,
                              List<CollectionEntry> collections, List<Revision> revisions, List<RefundEntry> refunds,
                              BooleanSupplier excessOpened, UUID viewerId) {
        var history = new ArrayList<HistoryEntry>(changes.size() + 1);
        history.add(HistoryEntry.of("PLACED", header.placedAt(), null, null, false));
        history.addAll(changes);
        var review = ReviewState.of(lines.stream().anyMatch(OrderLine::requiresReview),
                reviews.stream().anyMatch(entry -> ReviewState.REJECTED.name().equals(entry.decision())),
                reviews.stream().anyMatch(entry -> ReviewState.APPROVED.name().equals(entry.decision())
                        && entry.contentsRevision() == header.contentsRevision()));
        return new OrderDetail(header.id(), header.trackingNumber(), header.version(), header.revision(),
                typeOf(header.guest()), header.status(), review.name(),
                Payment.of(header.paymentMethod(), new BigDecimal(header.summary().total()), collections, refunds,
                        excessOpened, header.customerUserId() != null && header.customerUserId().equals(viewerId)),
                header.placedAt().toString(), List.copyOf(lines), header.summary(), header.delivery(),
                List.copyOf(history), List.copyOf(revisions), List.copyOf(reviews),
                header.deliveryPerson(), List.copyOf(assignments), header.cancellationRequest(),
                header.guest() ? new GuestAccess(header.guestCredentialVersion()) : null);
    }

    private static String typeOf(boolean guest) {
        return guest ? "GUEST" : "ACCOUNT";
    }
}
