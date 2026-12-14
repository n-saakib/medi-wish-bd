package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;
import bd.mediwish.settings.StoreSettingsService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

/**
 * Ticket 33 reads of the signed-in User's own Orders. The owner is only the principal's User id; the account state is
 * not read, so a closing account reads what an active one does. Each read is one read-only snapshot. Ticket 38: the
 * detail's {@code cancellation} follows the current cutoff (the list reads no setting), and the owner may cancel an
 * eligible Order (D5, D6, D14).
 */
@Service
class OrderHistoryService {
    static final int PAGE_SIZE = 20;

    private final OrderHistoryRepository orders;
    private final StoreSettingsService settings;
    private final CustomerCancellation cancellation;
    private final CustomerPayments payments;

    OrderHistoryService(OrderHistoryRepository orders, StoreSettingsService settings,
                        CustomerCancellation cancellation, CustomerPayments payments) {
        this.orders = orders;
        this.settings = settings;
        this.cancellation = cancellation;
        this.payments = payments;
    }

    /** One page, newest first; a page past the end is empty with the real total and skips the page query. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    OrderHistoryViews.OrderPage page(UUID userId, int page) {
        long total = orders.count(userId);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<OrderHistoryViews.OrderListItem>of() : orders.page(userId, offset, PAGE_SIZE);
        return new OrderHistoryViews.OrderPage(items, page, PAGE_SIZE, total);
    }

    /**
     * The owned Order with its lines and (Ticket 35) its customer {@code payment}; absent (any reason) is
     * {@link OrderNotFoundException} and reads nothing more.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    OrderHistoryViews.OrderDetail detail(UUID userId, UUID orderId) {
        var order = orders.find(userId, orderId).orElseThrow(OrderNotFoundException::new);
        return complete(order, settings.cancellationCutoff());
    }

    /**
     * Ticket 38: cancels the owned Order when the current cutoff allows it and answers its detail. An Order the User
     * does not own (or that does not exist) is {@link OrderNotFoundException}; any other refusal is
     * {@code StaleUpdateException} with nothing written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    OrderHistoryViews.OrderDetail cancel(UUID userId, UUID orderId) {
        var locked = orders.lockOwned(orderId, userId).orElseThrow(OrderNotFoundException::new);
        Cutoff cutoff = cancellation.cancel(orderId, locked);
        return complete(orders.find(userId, orderId).orElseThrow(OrderNotFoundException::new), cutoff);
    }

    /** The lines, the cancellation option (Ticket 38) and the customer {@code payment} (Ticket 35). */
    private OrderHistoryViews.OrderDetail complete(OrderHistoryRepository.Found found, Cutoff cutoff) {
        var order = found.order();
        return payments.attach(order.withLines(orders.lines(order.id()))
                .withCancellation(CancellationRules.option(order.status(), cutoff, found.requested())));
    }
}
