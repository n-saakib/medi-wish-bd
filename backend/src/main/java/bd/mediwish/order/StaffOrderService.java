package bd.mediwish.order;

import bd.mediwish.user.UserRepository;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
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
 * (OD6, OD7).
 */
@Service
class StaffOrderService {
    static final int PAGE_SIZE = 20;
    /** D17: the most delivery people one picker read returns. */
    static final int DELIVERY_PEOPLE_LIMIT = 200;
    /** Statuses whose review may still be decided; Ticket 40 adds {@code READY_FOR_DELIVERY} (D6). */
    private static final Set<String> REVIEWABLE = Set.of("PLACED", "CONFIRMED", DispatchRules.READY);

    private final StaffOrderRepository orders;
    private final UserRepository users;
    private final Clock clock;

    StaffOrderService(StaffOrderRepository orders, UserRepository users, Clock clock) {
        this.orders = orders;
        this.users = users;
        this.clock = clock;
    }

    /**
     * One page of the Review queue when {@code reviewPending}, of the Orders with an open failed customer message when
     * {@code failedMessages} (Ticket 52), else of {@code status} ({@code null}: all); past the end is empty with the
     * real total and no page query.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.QueuePage queue(String status, boolean reviewPending, boolean failedMessages, int page) {
        long total = orders.count(status, reviewPending, failedMessages);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<StaffOrderViews.QueueItem>of()
                : orders.page(status, reviewPending, failedMessages, offset, PAGE_SIZE);
        return new StaffOrderViews.QueuePage(items, page, PAGE_SIZE, total);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.OrderDetail detail(UUID orderId) {
        return read(orderId);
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
                MDC.get("requestId"));
        // Guest and no-email Orders get no confirmation notice, so no row that would fan out to nothing is written.
        if (locked.customerHasEmail()) orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_CONFIRMED", now);
        return read(orderId);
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
        return read(orderId);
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
                requestId);
        // As ORDER_PLACED, the SMS channel always exists, so the notice row is written for every Order.
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_REJECTED", now);
        return read(orderId);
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
                version + 1, actorId, now, requestId);
        return read(orderId);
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
        return read(orderId);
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

    private StaffOrderViews.OrderDetail read(UUID orderId) {
        var header = orders.header(orderId).orElseThrow(OrderNotFoundException::new);
        return StaffOrderViews.detail(header, orders.lines(orderId), orders.history(orderId), orders.reviews(orderId),
                orders.assignments(orderId));
    }
}
