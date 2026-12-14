package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Ticket 35 customer refund requests (implementation plan W9, A4, section 5.1): the account and guest submits. Each runs
 * in one transaction under the Order's row lock (D3), reads the open request and the active collection in later
 * statements and writes everything or nothing: a {@code CUSTOMER} request of C − R (Ticket 36 D11: {@code R} is the
 * sum of the recorded Refunds, read only when no request is open), the version bump (D4) and one
 * {@code REFUND_REQUESTED} intent at one instant. A submit while a request is open answers it and writes nothing
 * (D13); nothing refundable is {@link StaleUpdateException}. The answer is read inside the same transaction, under the
 * lock. The account state is not consulted (D18). The answer carries Ticket 38's {@code cancellation} under the current
 * cutoff, as every customer view does.
 */
@Service
class RefundService {
    static final String REQUESTED_EVENT = "REFUND_REQUESTED";

    private final RefundRequestRepository refunds;
    private final CodCollectionRepository collections;
    private final StaffOrderRepository staffOrders;
    private final OrderHistoryRepository orders;
    private final CustomerPayments payments;
    private final StoreSettingsService settings;
    private final Clock clock;

    RefundService(RefundRequestRepository refunds, CodCollectionRepository collections,
                  StaffOrderRepository staffOrders, OrderHistoryRepository orders, CustomerPayments payments,
                  StoreSettingsService settings, Clock clock) {
        this.refunds = refunds;
        this.collections = collections;
        this.staffOrders = staffOrders;
        this.orders = orders;
        this.payments = payments;
        this.settings = settings;
        this.clock = clock;
    }

    /** The User's own Order (else {@link OrderNotFoundException}) after the submit, as the account detail. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    OrderHistoryViews.OrderDetail submitAccount(UUID userId, UUID orderId, String reason) {
        long version = refunds.lockAccount(orderId, userId).orElseThrow(OrderNotFoundException::new);
        submit(orderId, version, reason);
        var order = orders.find(userId, orderId).orElseThrow(OrderNotFoundException::new);
        return complete(order);
    }

    /**
     * The granted guest Order (else {@link AuthenticationRequiredException}, as a revoked grant) after the submit, as
     * the tracked Order.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    OrderHistoryViews.TrackedOrder submitGuest(GuestOrderAccess.Grant grant, String reason) {
        long version = refunds.lockGuest(grant.orderId(), grant.version())
                .orElseThrow(AuthenticationRequiredException::new);
        submit(grant.orderId(), version, reason);
        var order = orders.guestDetail(grant.orderId(), grant.version())
                .orElseThrow(AuthenticationRequiredException::new);
        return OrderHistoryViews.TrackedOrder.of(complete(order));
    }

    /** The lines, the customer {@code payment} and (Ticket 38) the cancellation option under the current cutoff. */
    private OrderHistoryViews.OrderDetail complete(OrderHistoryRepository.Found found) {
        var order = found.order();
        return payments.attach(order.withLines(orders.lines(order.id())).withCancellation(
                CancellationRules.option(order.status(), settings.cancellationCutoff(), found.requested())));
    }

    private void submit(UUID orderId, long version, String reason) {
        boolean open = refunds.open(orderId).isPresent();
        BigDecimal collected = open ? null : collections.active(orderId);
        BigDecimal refunded = open ? null : refunds.completedSum(orderId);
        switch (RefundRules.submit(open, collected, refunded)) {
            case EXISTING -> { }
            case NOTHING -> throw new StaleUpdateException();
            case CREATE -> {
                var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
                UUID id = UUID.randomUUID();
                refunds.insertCustomer(id, orderId, RefundRules.outstanding(collected, refunded), reason, now,
                        version + 1, MDC.get("requestId"));
                staffOrders.bumpVersion(orderId);
                refunds.insertOutbox(UUID.randomUUID(), orderId, id, REQUESTED_EVENT, now);
            }
        }
    }
}
