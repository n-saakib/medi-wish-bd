package bd.mediwish.order;

import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 34 staff Order review: the queue, one Order's details and the {@code PLACED -> CONFIRMED} transition. Each
 * read is one read-only snapshot. Confirmation runs in one transaction under the Order's row lock: the status, the
 * version bump, the audit row and, only for an account Order whose customer has an email, the {@code ORDER_CONFIRMED}
 * outbox row are written together or not at all. The customer's account state is not consulted.
 */
@Service
class StaffOrderService {
    static final int PAGE_SIZE = 20;

    private final StaffOrderRepository orders;
    private final Clock clock;

    StaffOrderService(StaffOrderRepository orders, Clock clock) {
        this.orders = orders;
        this.clock = clock;
    }

    /** One page of {@code status} ({@code null}: all); past the end is empty with the real total and no page query. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    StaffOrderViews.QueuePage queue(String status, int page) {
        long total = orders.count(status);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<StaffOrderViews.QueueItem>of() : orders.page(status, offset, PAGE_SIZE);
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
        orders.insertStatusChange(UUID.randomUUID(), orderId, version + 1, actorId, now, MDC.get("requestId"));
        // Guest and no-email Orders get no confirmation notice, so no row that would fan out to nothing is written.
        if (locked.customerHasEmail()) orders.insertOutbox(UUID.randomUUID(), orderId, now);
        return read(orderId);
    }

    private StaffOrderViews.OrderDetail read(UUID orderId) {
        var header = orders.header(orderId).orElseThrow(OrderNotFoundException::new);
        return StaffOrderViews.detail(header, orders.lines(orderId), orders.history(orderId));
    }
}
