package bd.mediwish.order;

import org.springframework.stereotype.Component;

/**
 * Ticket 35 (W9, A6): adds the customer {@code payment} to an Order the caller has already found, in the caller's
 * transaction, with two statements: the active collection and the newest visible refund request. Shared by the account
 * detail, the guest read and both refund submits.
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
        return order.withPayment(OrderHistoryViews.CustomerPayment.of(collections.active(order.id()),
                refunds.latestVisible(order.id())));
    }
}
