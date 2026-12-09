package bd.mediwish.order;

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
 * by review (D14). The customer's account state is not consulted.
 */
@Service
class StaffOrderService {
    static final int PAGE_SIZE = 20;
    /** Statuses whose review may still be decided; Ticket 40 adds {@code READY_FOR_DELIVERY}. */
    private static final Set<String> REVIEWABLE = Set.of("PLACED", "CONFIRMED");

    private final StaffOrderRepository orders;
    private final Clock clock;

    StaffOrderService(StaffOrderRepository orders, Clock clock) {
        this.orders = orders;
        this.clock = clock;
    }

    /**
     * One page of the Review queue when {@code reviewPending}, else of {@code status} ({@code null}: all); past the end
     * is empty with the real total and no page query.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.QueuePage queue(String status, boolean reviewPending, int page) {
        long total = orders.count(status, reviewPending);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<StaffOrderViews.QueueItem>of()
                : orders.page(status, reviewPending, offset, PAGE_SIZE);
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

    /**
     * Locks the Order, then reads its review state in a later statement (D7), and accepts only a {@code PLACED} or
     * {@code CONFIRMED} Order at {@code version} whose review is {@code PENDING} (D5).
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
        return StaffOrderViews.detail(header, orders.lines(orderId), orders.history(orderId), orders.reviews(orderId));
    }
}
