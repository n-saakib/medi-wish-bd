package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.UserRepository;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Ticket 34 staff Order review: the queue, one Order's details and the {@code PLACED -> CONFIRMED} transition; Ticket
 * 37 adds the Review queue and the manual review commands. Each read is one read-only snapshot. Every command runs in
 * one transaction under the Order's row lock and writes everything or nothing: confirmation writes the status, the
 * version bump, the audit row and, only for an account Order whose customer has an email, the {@code ORDER_CONFIRMED}
 * outbox row; approval writes the version bump and one approval row; rejection cancels the Order and writes the
 * version bump, the rejection row, the audit row and one {@code ORDER_REJECTED} outbox row. Confirmation is not gated
 * by review (D14). The customer's account state is not consulted. Ticket 40 adds "Mark ready" with the assignee and
 * reassignment while ready: both lock the Order first, then read the target User with
 * {@link UserRepository#findByIdForShare} (the {@code users} row {@code FOR SHARE}, then its role in a later statement,
 * D7), so the lock order is always {@code orders} then {@code users}; neither consults review (D6) nor writes a notice
 * (OD6, OD7). Ticket 41 adds the staff delivery outcomes (D7, D8, OD3, OD4): retry ({@code FAILED_DELIVERY ->
 * OUT_FOR_DELIVERY} to an eligible person read as in ready), returned ({@code FAILED_DELIVERY -> RETURNED}; Ticket 43
 * D7: also {@code OUT_FOR_DELIVERY -> RETURNED} when the Order has a Cancellation Request) and a failed
 * attempt on an Out Order whose assignee is no longer eligible (the assignee read {@code FOR SHARE} after the lock).
 * Each writes the status, one status change, an assignment row only when a retry changes the assignee, and one outbox
 * row at one instant; none writes a collection, refund, payment or stock change (D16), and a retry never rewrites the
 * dispatched snapshot (D9). Ticket 42 adds recording a Delivered Order's actual COD collection and voiding it (OD1,
 * OD6): both lock the Order row, read the active collection in a later statement and write one collection row or its
 * void columns and the version bump at one instant; neither changes the status nor writes a notice or payment
 * attempt (D15, D16). Ticket 38 adds the support cancellation (D4): from Placed, Confirmed or Ready for delivery at the
 * expected version, with a required reason, one status change and one {@code ORDER_CANCELLED} intent; the cancellation
 * cutoff is never read. Ticket 39 adds the support-agreed revision (D3, D4): from the same statuses and version it
 * lowers quantities from the accepted line values only, and writes one revision record with its full line snapshot, the
 * revision number and version bump (and, for a flagged line, the contents revision) and one {@code ORDER_REVISED}
 * intent; the status, {@code order_lines} and the accepted money columns are never written. Ticket 35 adds refund
 * review and the refund side of record and void (implementation plan A4, section 5.1): under the same Order row lock, a
 * record whose collection exceeds the total opens a pending {@code COLLECTION_EXCESS} request when none is open (D14),
 * a void refuses an approved obligation and withdraws a pending excess request, and a review approves or rejects the
 * Order's one pending request with the version bump and one {@code REFUND_*} intent at one instant (a rejection may
 * then open the deferred excess request, OD21). A staff member may not review a request on their own Order (OD13). No
 * money is sent and the collection never changes. Ticket 36 adds recording the manually completed Refund of the
 * approved request (D1 to D12), under the same lock: the Refund row, the request's completion, the version bump and one
 * {@code REFUND_COMPLETED} intent at one instant; {@code R} (the recorded Refunds) replaces the Ticket 35 constant in
 * review and void. Ticket 43 adds the Cancellation Request after dispatch and its coordination notes (D3, D4, D19):
 * each locks the Order row, reads the request state in a later statement and writes one insert-only row and the version
 * bump at one instant; no status, line, money, review, assignment or notice is written, so a request is never a
 * cancellation, return or refund.
 */
@Service
class StaffOrderService {
    static final int PAGE_SIZE = 20;
    /** D17: the most delivery people one picker read returns. */
    static final int DELIVERY_PEOPLE_LIMIT = 200;
    /** Statuses whose review may still be decided; Ticket 40 adds {@code READY_FOR_DELIVERY} (D6). */
    private static final Set<String> REVIEWABLE = Set.of("PLACED", "CONFIRMED", DispatchRules.READY);

    private final StaffOrderRepository orders;
    private final CodCollectionRepository collections;
    private final RefundRequestRepository refunds;
    private final UserRepository users;
    private final Clock clock;

    StaffOrderService(StaffOrderRepository orders, CodCollectionRepository collections,
                      RefundRequestRepository refunds, UserRepository users, Clock clock) {
        this.orders = orders;
        this.collections = collections;
        this.refunds = refunds;
        this.users = users;
        this.clock = clock;
    }

    /**
     * One page of the Review queue when {@code reviewPending}, of Ticket 42's Cash to record when
     * {@code collectionDue}, of the Orders with an open failed customer message when {@code failedMessages}
     * (Ticket 52), of the Orders with a pending ({@code PENDING}, Ticket 35) or an approved, unrecorded
     * ({@code APPROVED}, Ticket 36) refund request when {@code refund} is set, else of {@code status} ({@code null}:
     * all); past the end is empty with the real total and no page query.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.QueuePage queue(String status, boolean reviewPending, boolean collectionDue, boolean failedMessages,
                                    String refund, int page) {
        long total = orders.count(status, reviewPending, collectionDue, failedMessages, refund);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<StaffOrderViews.QueueItem>of()
                : orders.page(status, reviewPending, collectionDue, failedMessages, refund, offset, PAGE_SIZE);
        return new StaffOrderViews.QueuePage(items, page, PAGE_SIZE, total);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.OrderDetail detail(UUID orderId, UUID actorId) {
        return read(orderId, actorId);
    }

    /**
     * Confirms a {@code PLACED} Order at the version the staff member saw. A version mismatch, a lost race, a retried
     * confirm and an Order no longer {@code PLACED} are all {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail confirm(UUID orderId, long version, UUID actorId) {
        var locked = orders.lockForConfirm(orderId).orElseThrow(OrderNotFoundException::new);
        if (locked.version() != version || !"PLACED".equals(locked.status())) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markConfirmed(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, "PLACED", "CONFIRMED", version + 1, actorId, now,
                MDC.get("requestId"), null);
        // Guest and no-email Orders get no confirmation notice, so no row that would fan out to nothing is written.
        if (locked.customerHasEmail()) orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_CONFIRMED", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 37: records one approval of the Order's current contents revision at the version the staff member saw.
     * The status, snapshot and payment are unchanged and no notice is written (owner OQ6). Every refusal (D5) is
     * {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail approve(UUID orderId, long version, UUID actorId) {
        var locked = lockPending(orderId, version);
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.bumpVersion(orderId);
        orders.insertReview(UUID.randomUUID(), orderId, ReviewState.APPROVED, locked.contentsRevision(), version + 1,
                null, actorId, now, MDC.get("requestId"));
        return read(orderId, actorId);
    }

    /**
     * Ticket 37: rejects the whole Order with the staff member's reason: the status becomes {@code CANCELLED} and the
     * rejection row, the status change and the {@code ORDER_REJECTED} intent share one time (D8). Every refusal (D5) is
     * {@link StaleUpdateException} with nothing written. No money is touched.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail reject(UUID orderId, long version, String reason, UUID actorId) {
        var locked = lockPending(orderId, version);
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        String requestId = MDC.get("requestId");
        orders.markCancelled(orderId);
        orders.insertReview(UUID.randomUUID(), orderId, ReviewState.REJECTED, locked.contentsRevision(), version + 1,
                reason, actorId, now, requestId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, locked.status(), "CANCELLED", version + 1, actorId, now,
                requestId, null);
        // As ORDER_PLACED, the SMS channel always exists, so the notice row is written for every Order.
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_REJECTED", now);
        return read(orderId, actorId);
    }

    /** Ticket 40 D17: the eligible delivery people for the staff picker. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.DeliveryPeople deliveryPeople() {
        return orders.deliveryPeople(DELIVERY_PEOPLE_LIMIT);
    }

    /**
     * Ticket 40 D3: marks a {@code CONFIRMED} Order ready for delivery with an eligible assignee, writing the status,
     * the assignee, one assignment row and one status change at one time. A version mismatch, another status and an
     * ineligible or unknown target are {@link StaleUpdateException} with nothing written; review is not consulted (D6).
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail ready(UUID orderId, long version, UUID deliveryPersonId, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        // Version and status first, so a stale request never waits on the target's users row (plan section 5).
        if (DispatchRules.ready(locked.status(), locked.version(), version, true) != DispatchRules.Outcome.OK
                || !eligible(deliveryPersonId)) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        String requestId = MDC.get("requestId");
        orders.markReady(orderId, deliveryPersonId);
        orders.insertAssignment(UUID.randomUUID(), orderId, deliveryPersonId, version + 1, actorId, now, requestId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, DispatchRules.CONFIRMED, DispatchRules.READY,
                version + 1, actorId, now, requestId, null);
        return read(orderId, actorId);
    }

    /**
     * Ticket 40 OD4: replaces the assignee of a {@code READY_FOR_DELIVERY} Order with another eligible person (also the
     * repair after the assignee became ineligible, OD11): the version bump and one assignment row, no status change.
     * Every refusal, including the same assignee, is {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail reassign(UUID orderId, long version, UUID deliveryPersonId, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (DispatchRules.reassign(locked.status(), locked.version(), version, true,
                deliveryPersonId.equals(locked.deliveryPersonId())) != DispatchRules.Outcome.OK
                || !eligible(deliveryPersonId)) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.reassign(orderId, deliveryPersonId);
        orders.insertAssignment(UUID.randomUUID(), orderId, deliveryPersonId, version + 1, actorId, now,
                MDC.get("requestId"));
        return read(orderId, actorId);
    }

    /**
     * Ticket 41 D7, OD4: sends a {@code FAILED_DELIVERY} Order out again with an eligible delivery person (the same or
     * another): the status, the assignee, an assignment row only when the assignee changes, one status change and a
     * second {@code ORDER_OUT_FOR_DELIVERY} intent at one time; {@code dispatched_*} stay as at the first pickup. A
     * version mismatch, another status and an ineligible or unknown target (also the ineligible current assignee) are
     * {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail retry(UUID orderId, long version, UUID deliveryPersonId, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        // Version and status first, so a stale request never waits on the target's users row (as ready).
        if (DispatchRules.fromFailed(locked.status(), locked.version(), version) != DispatchRules.Outcome.OK
                || !eligible(deliveryPersonId)) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        String requestId = MDC.get("requestId");
        orders.markRetry(orderId, deliveryPersonId);
        if (!deliveryPersonId.equals(locked.deliveryPersonId())) {
            orders.insertAssignment(UUID.randomUUID(), orderId, deliveryPersonId, version + 1, actorId, now,
                    requestId);
        }
        orders.insertStatusChange(UUID.randomUUID(), orderId, DispatchRules.FAILED, DispatchRules.OUT, version + 1,
                actorId, now, requestId, null);
        // The pickup notice again (D14, D15): the partial uk_outbox_events_order admits one row per attempt.
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_OUT_FOR_DELIVERY", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 41 D8, OD6: records that the parcel of a {@code FAILED_DELIVERY} Order is back: the status, one status
     * change and one {@code ORDER_RETURNED} intent. Ticket 43 D7: an {@code OUT_FOR_DELIVERY} Order with a Cancellation
     * Request (read in a later statement, only at Out) is accepted the same way, from {@code OUT_FOR_DELIVERY}. No money,
     * refund or stock is touched. Every refusal is {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail returned(UUID orderId, long version, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        boolean requested = DispatchRules.OUT.equals(locked.status()) && orders.cancellationRequested(orderId);
        if (DispatchRules.returned(locked.status(), locked.version(), version, requested) != DispatchRules.Outcome.OK)
            throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markReturned(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, locked.status(), DispatchRules.RETURNED,
                version + 1, actorId, now, MDC.get("requestId"), null);
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_RETURNED", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 38 D4, D10, D11: a support cancellation of a {@code PLACED}, {@code CONFIRMED} or {@code READY_FOR_DELIVERY}
     * Order at the version the staff member saw, whatever the cutoff (never read): the status, one status change with
     * the staff actor and the stripped {@code reason} as its note, and one {@code ORDER_CANCELLED} intent at one time.
     * The database allows a {@code CANCELLED} row without a note, so the reason is required here. Every refusal is
     * {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail cancel(UUID orderId, long version, String reason, UUID actorId) {
        if (reason == null || reason.isBlank()) throw new InvalidRequestException();
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (CancellationRules.support(locked.status(), locked.version(), version) != DispatchRules.Outcome.OK)
            throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markCancelled(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, locked.status(), "CANCELLED", version + 1, actorId, now,
                MDC.get("requestId"), reason);
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_CANCELLED", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 39 D3, D4: a support-agreed revision of a {@code PLACED}, {@code CONFIRMED} or {@code READY_FOR_DELIVERY}
     * Order at the version the staff member saw. The lock, the state check and the cap come first (each is
     * {@link StaleUpdateException}, so a well-formed replay is always stale); then {@link RevisionRules#apply} refuses
     * an unknown line, a quantity that is not lower and an empty result ({@link InvalidRequestException}). One revision
     * record with the full line snapshot, the counters and one {@code ORDER_REVISED} intent share one time and request
     * id; a failure rolls everything back. Money is the accepted line values only (FR-PRICE-07); no catalog is read.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail revise(UUID orderId, StaffOrderRequests.Revise request, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (CancellationRules.support(locked.status(), locked.version(), request.version())
                != DispatchRules.Outcome.OK) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // Later statement (Ticket 37 D7): the inputs include every revision committed before the lock was granted.
        var inputs = orders.revisionInputs(orderId);
        if (RevisionRules.capReached(inputs.revisionNumber())) throw new StaleUpdateException();
        var revised = RevisionRules.apply(inputs.lines(), request.changes(), inputs.fee());
        int number = inputs.revisionNumber() + 1;
        long version = request.version() + 1;
        String requestId = MDC.get("requestId");
        orders.insertRevision(UUID.randomUUID(), orderId, number, version, revised, request.note(), actorId, now,
                requestId);
        orders.insertRevisionLines(orderId, number, revised.lines());
        orders.markRevised(orderId, revised.material());
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_REVISED", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 43 D3, D4: records the Cancellation Request of an {@code OUT_FOR_DELIVERY} or {@code FAILED_DELIVERY} Order
     * at the version the staff member saw: one request row and the version bump at one instant. The status, lines,
     * money, review, assignment and notices are not written. A version mismatch, another status and a request already
     * recorded are {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail recordCancellationRequest(UUID orderId, StaffOrderRequests.RequestCancellation request,
                                                          UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        // Later statement (Ticket 37 D7): it sees a request committed before the lock was granted.
        boolean exists = orders.cancellationRequested(orderId);
        if (CancellationRules.request(locked.status(), locked.version(), request.version(), exists)
                != DispatchRules.Outcome.OK) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.insertCancellationRequest(UUID.randomUUID(), orderId, request.reason(), request.note(),
                request.version() + 1, actorId, now, MDC.get("requestId"));
        orders.bumpVersion(orderId);
        return read(orderId, actorId);
    }

    /**
     * Ticket 43 D19: appends one delivery-coordination note to the open Cancellation Request at the version the staff
     * member saw: one note row and the version bump at one instant. A version mismatch, no request, a request already
     * settled by Delivered or Returned and a 20th note already held are {@link StaleUpdateException} with nothing
     * written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail addCoordinationNote(UUID orderId, StaffOrderRequests.CoordinationNote request,
                                                    UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        var state = orders.cancellationNoteState(orderId);
        if (CancellationRules.note(locked.status(), locked.version(), request.version(), state.requestExists(),
                state.notes()) != DispatchRules.Outcome.OK) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.insertCancellationNote(UUID.randomUUID(), orderId, request.note(), request.version() + 1, actorId, now,
                MDC.get("requestId"));
        orders.bumpVersion(orderId);
        return read(orderId, actorId);
    }

    /**
     * Ticket 41 OD3: records a failed attempt with the stripped {@code note} on an {@code OUT_FOR_DELIVERY} Order whose
     * assignee is no longer eligible (read {@code FOR SHARE} after the Order lock): the status, one status change with
     * the staff actor and one {@code ORDER_DELIVERY_FAILED} intent. A version mismatch, another status and an eligible
     * assignee are {@link StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail recordFailed(UUID orderId, long version, String note, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        // Version and status first, then the assignee's eligibility (an eligible assignee refuses the command).
        if (DispatchRules.staffFailed(locked.status(), locked.version(), version) != DispatchRules.Outcome.OK
                || eligible(locked.deliveryPersonId())) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markFailed(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, DispatchRules.OUT, DispatchRules.FAILED, version + 1,
                actorId, now, MDC.get("requestId"), note);
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_DELIVERY_FAILED", now);
        return read(orderId, actorId);
    }

    /**
     * Ticket 42 C7: records the cash actually received for a {@code DELIVERED} Order with no active collection, at the
     * version the staff member saw: one collection row (actor, record time and request id written here) and the version
     * bump at one instant; nothing else changes. A version mismatch, another status and an active collection are
     * {@link StaleUpdateException}; then a time before the pickup minute or after now, and (OD5) an amount differing
     * from the payable total without a note, are {@link InvalidRequestException}. Every refusal writes
     * nothing. Ticket 35 D14: an amount above the total opens a pending {@code COLLECTION_EXCESS} request of the excess
     * at the collection's version, without an intent, unless a request is open (OD12, OD18).
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail recordCollection(UUID orderId, long version, BigDecimal amount, Instant collectedAt,
                                                 String note, UUID actorId) {
        var locked = orders.lockForCollection(orderId).orElseThrow(OrderNotFoundException::new);
        boolean hasActive = collections.active(orderId) != null;
        if (CodCollectionRules.record(locked.status(), locked.version(), version, hasActive)
                != CodCollectionRules.Outcome.OK) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // Ticket 39: the payable follows the latest revision; read after the lock, in its own statement.
        BigDecimal payable = orders.payable(orderId);
        if (CodCollectionRules.timeAllowed(collectedAt, locked.dispatchedAt(), now) != CodCollectionRules.Outcome.OK
                || CodCollectionRules.noteAllowed(amount, payable, note) != CodCollectionRules.Outcome.OK)
            throw new InvalidRequestException();
        orders.bumpVersion(orderId);
        collections.insert(UUID.randomUUID(), orderId, amount, collectedAt, note, version + 1, actorId, now,
                MDC.get("requestId"));
        BigDecimal excess = CodCollectionRules.figures(payable, amount).excess();
        if (excess.signum() > 0 && refunds.open(orderId).isEmpty())
            refunds.insertExcess(UUID.randomUUID(), orderId, excess, now, version + 1, MDC.get("requestId"));
        return read(orderId, actorId);
    }

    /**
     * Ticket 42 OD6: voids the Order's active collection with the staff member's reason at the version they saw: the
     * void columns, once, and the version bump at one instant; the amount, time and note stay as recorded. A version
     * mismatch and no active collection are {@link StaleUpdateException} with nothing written. Ticket 35 (section
     * 5.1): then an approved refund obligation or (Ticket 36 D13) any recorded Refund is {@link InvalidRequestException}
     * with nothing written; otherwise a
     * pending {@code COLLECTION_EXCESS} request is withdrawn by the voider at the void's version (no intent) and a
     * pending {@code CUSTOMER} request stays pending (OD17).
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail voidCollection(UUID orderId, long version, String reason, UUID actorId) {
        var locked = orders.lockForCollection(orderId).orElseThrow(OrderNotFoundException::new);
        boolean hasActive = collections.active(orderId) != null;
        if (CodCollectionRules.voidable(locked.version(), version, hasActive) != CodCollectionRules.Outcome.OK)
            throw new StaleUpdateException();
        var open = refunds.open(orderId);
        BigDecimal approvedOpen = open.filter(request -> RefundRules.APPROVED.equals(request.state()))
                .map(RefundRequestRepository.OpenRequest::approvedAmount).orElse(RefundRules.ZERO);
        if (!RefundRules.voidAllowed(approvedOpen, refunds.completedSum(orderId))) throw new InvalidRequestException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.bumpVersion(orderId);
        if (open.filter(request -> request.pending() && RefundRules.EXCESS.equals(request.source())).isPresent())
            refunds.withdrawPending(orderId, actorId, now, version + 1);
        collections.voidActive(orderId, version + 1, actorId, now, reason);
        return read(orderId, actorId);
    }

    /**
     * Ticket 35 A4: approves or rejects the Order's one pending refund request at the version the staff member saw.
     * Under the Order row lock: the actor's own Order is {@link OwnOrderRefundReviewException} (OD13); a version
     * mismatch or no pending request is {@link StaleUpdateException}; an approval outside the D19 floor (OD23) and the
     * cap C - R is {@link InvalidRequestException}; every refusal writes nothing. A decision writes the decision
     * columns, the version bump and one {@code REFUND_APPROVED} or {@code REFUND_REJECTED} intent at one instant; a
     * rejection then opens the deferred excess request (D14, OD21) when the active collection has an excess and none
     * was opened for it. The excess check reads one more statement only when it can matter.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail reviewRefund(UUID orderId, StaffOrderRequests.Review review, UUID actorId) {
        var locked = orders.lockForRefundReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (actorId.equals(locked.customerUserId())) throw new OwnOrderRefundReviewException();
        if (locked.lock().version() != review.version()) throw new StaleUpdateException();
        var pending = refunds.open(orderId).filter(RefundRequestRepository.OpenRequest::pending)
                .orElseThrow(StaleUpdateException::new);
        BigDecimal active = collections.active(orderId);
        // Ticket 39: the payable follows the latest revision; read after the lock, in its own statement.
        BigDecimal excess = CodCollectionRules.figures(orders.payable(orderId), active).excess();
        long next = review.version() + 1;
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (review.outcome() == StaffOrderRequests.Outcome.APPROVE) {
            BigDecimal refunded = refunds.completedSum(orderId);
            BigDecimal floor = RefundRules.floor(pending.source(), RefundRules.unreturnedExcess(excess, refunded),
                    () -> refunds.excessOpenedForActive(orderId));
            BigDecimal cap = RefundRules.outstanding(active, refunded);
            if (!RefundRules.approvable(review.amount(), floor, cap)) throw new InvalidRequestException();
            refunds.approve(pending.id(), review.amount(), review.reason(), actorId, now, next);
            orders.bumpVersion(orderId);
            refunds.insertOutbox(UUID.randomUUID(), orderId, pending.id(), "REFUND_APPROVED", now);
        } else {
            refunds.reject(pending.id(), review.reason(), actorId, now, next);
            orders.bumpVersion(orderId);
            refunds.insertOutbox(UUID.randomUUID(), orderId, pending.id(), "REFUND_REJECTED", now);
            if (excess.signum() > 0) {
                BigDecimal unreturned = RefundRules.unreturnedExcess(excess, refunds.completedSum(orderId));
                if (unreturned.signum() > 0 && !refunds.excessOpenedForActive(orderId))
                    refunds.insertExcess(UUID.randomUUID(), orderId, unreturned, now, next, MDC.get("requestId"));
            }
        }
        return read(orderId, actorId);
    }

    /**
     * Ticket 36 A6, A7: records the manually completed Refund of the Order's one {@code APPROVED} request at the
     * version the staff member saw. Under the Order row lock: the actor's own Order is
     * {@link OwnOrderRefundReviewException} (D9); a version mismatch or no approved request is
     * {@link StaleUpdateException}; no active collection is {@link IllegalStateException} (D6, unreachable); an amount
     * outside the D5 floor and the approval, a short amount without a note and a money date outside D7 are
     * {@link InvalidRequestException}; every refusal writes nothing. Otherwise one Refund, the request's completion, the
     * version bump and one {@code REFUND_COMPLETED} intent are written at one instant (D15). The unrecorded rest of the
     * approval closes with the request (Q1). No money moves.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    StaffOrderViews.OrderDetail recordRefund(UUID orderId, StaffOrderRequests.RefundRecordBody record, UUID actorId) {
        var locked = orders.lockForRefundReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (actorId.equals(locked.customerUserId())) throw new OwnOrderRefundReviewException();
        if (locked.lock().version() != record.version()) throw new StaleUpdateException();
        var approved = refunds.open(orderId).filter(RefundRequestRepository.OpenRequest::approved)
                .orElseThrow(StaleUpdateException::new);
        var collection = collections.activeCollection(orderId);
        if (collection == null) throw new IllegalStateException("Refund without an active collection");
        BigDecimal refunded = refunds.completedSum(orderId);
        // Ticket 39: the payable follows the latest revision; read after the lock, in its own statement.
        BigDecimal excess = CodCollectionRules.figures(orders.payable(orderId), collection.amount()).excess();
        BigDecimal floor = RefundRules.recordFloor(RefundRules.unreturnedExcess(excess, refunded),
                approved.approvedAmount());
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (!RefundRules.recordable(record.amount(), floor, approved.approvedAmount(), record.note())
                || !RefundRules.dateAllowed(record.refundedOn(), collection.collectedAt(), now))
            throw new InvalidRequestException();
        if (refunded.add(record.amount()).compareTo(collection.amount()) > 0)
            throw new IllegalStateException("Refunds would exceed the collection");
        refunds.insertRefund(UUID.randomUUID(), orderId, approved.id(), record.amount(), record.refundedOn(),
                record.reference(), record.note(), actorId, now, record.version() + 1, MDC.get("requestId"));
        refunds.complete(approved.id());
        orders.bumpVersion(orderId);
        refunds.insertOutbox(UUID.randomUUID(), orderId, approved.id(), "REFUND_COMPLETED", now);
        return read(orderId, actorId);
    }

    /** D7: read after the Order lock, the target's {@code users} row shared, then its role; unknown is ineligible. */
    private boolean eligible(UUID userId) {
        return users.findByIdForShare(userId)
                .map(user -> DispatchRules.eligible(user.role(), user.accountState())).orElse(false);
    }

    /**
     * Locks the Order, then reads its review state in a later statement (D7), and accepts only a {@code PLACED},
     * {@code CONFIRMED} or (Ticket 40) {@code READY_FOR_DELIVERY} Order at {@code version} whose review is
     * {@code PENDING} (D5).
     */
    private StaffOrderRepository.ReviewLock lockPending(UUID orderId, long version) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        if (locked.version() != version || !REVIEWABLE.contains(locked.status())) throw new StaleUpdateException();
        if (orders.reviewState(orderId, locked.contentsRevision()) != ReviewState.PENDING)
            throw new StaleUpdateException();
        return locked;
    }

    /**
     * The staff detail as {@code actorId} sees it (A7 {@code ownOrder}); the D14 excess check runs only for a pending
     * {@code CUSTOMER} request with an unreturned excess (Ticket 36 D12).
     */
    private StaffOrderViews.OrderDetail read(UUID orderId, UUID actorId) {
        var header = orders.header(orderId).orElseThrow(OrderNotFoundException::new);
        // Ticket 43: the notes are one more statement, only for an Order with a request.
        if (header.cancellationRequest() != null) header = header.withNotes(orders.cancellationNotes(orderId));
        return StaffOrderViews.detail(header, orders.lines(orderId), orders.history(orderId), orders.reviews(orderId),
                orders.assignments(orderId), collections.list(orderId), orders.revisions(orderId),
                refunds.list(orderId), () -> refunds.excessOpenedForActive(orderId), actorId);
    }
}
