package bd.mediwish.order;

import org.springframework.stereotype.Component;

/**
 * Ticket 35 (W9, A6): adds the customer {@code payment} to an Order the caller has already found, in the caller's
 * transaction, with two statements: the active collection and the newest visible refund request with {@code R} (Ticket
 * 36 A4). Shared by the account detail, the guest read and both refund submits.
 */
@Component
class CustomerPayments {
    private final CodCollectionRepository collections;
    private final RefundRequestRepository refunds;

    CustomerPayments(CodCollectionRepository collections, RefundRequestRepository refunds) {
        this.collections = collections;
        this.refunds = refunds;
    }

    OrderHistoryViews.OrderDetail attach(OrderHistoryViews.OrderDetail order) {
        var active = collections.active(order.id());
        var visible = refunds.latestVisible(order.id());
        return order.withPayment(OrderHistoryViews.CustomerPayment.of(active, visible.refunded(), visible.refund()));
    }
}
