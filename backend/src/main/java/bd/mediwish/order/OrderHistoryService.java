package bd.mediwish.order;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

/**
 * Ticket 33 reads of the signed-in User's own Orders. The owner is only the principal's User id; the account state is
 * not read, so a closing account reads what an active one does. Each read is one read-only snapshot.
 */
@Service
class OrderHistoryService {
    static final int PAGE_SIZE = 20;

    private final OrderHistoryRepository orders;

    OrderHistoryService(OrderHistoryRepository orders) {
        this.orders = orders;
    }

    /** One page, newest first; a page past the end is empty with the real total and skips the page query. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    OrderHistoryViews.OrderPage page(UUID userId, int page) {
        long total = orders.count(userId);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<OrderHistoryViews.OrderListItem>of() : orders.page(userId, offset, PAGE_SIZE);
        return new OrderHistoryViews.OrderPage(items, page, PAGE_SIZE, total);
    }

    /** The owned Order with its lines; absent (any reason) is {@link OrderNotFoundException}. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    OrderHistoryViews.OrderDetail detail(UUID userId, UUID orderId) {
        var order = orders.find(userId, orderId).orElseThrow(OrderNotFoundException::new);
        return order.withLines(orders.lines(order.id()));
    }
}
