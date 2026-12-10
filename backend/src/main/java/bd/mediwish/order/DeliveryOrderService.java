package bd.mediwish.order;

import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 40 delivery-person reads and pickup (implementation plan D5, D7, D12, D23). The caller sees only Orders
 * assigned to them in {@code READY_FOR_DELIVERY} or {@code OUT_FOR_DELIVERY}, and nothing while they are not eligible
 * (role exactly DeliveryPerson and an {@code ACTIVE} account, read per request). Pickup runs in one transaction: the
 * Order row lock ({@link StaffOrderRepository#lockForReview}), then the caller's {@code users} row {@code FOR SHARE}
 * and role ({@link UserRepository#findByIdForShare}), then the review state of the locked contents revision; checked in
 * D12 order, it writes {@code OUT_FOR_DELIVERY} with the dispatched snapshot, one status change with the assignee as
 * actor and one {@code ORDER_OUT_FOR_DELIVERY} outbox row at one instant, or nothing. Ticket 41 adds the assignee's
 * outcomes (D5, D6, OD1): Delivered and a failed attempt with a note, under the same lock order, checked by
 * {@link DispatchRules#outcome}; each writes its status, one status change (the assignee as actor, the note only for a
 * failure) and one outbox row ({@code ORDER_DELIVERED} or {@code ORDER_DELIVERY_FAILED}) at one instant, or nothing.
 * Neither writes a collection, refund, payment or stock change (D16).
 */
@Service
class DeliveryOrderService {
    static final int PAGE_SIZE = 20;

    private final DeliveryOrderRepository deliveries;
    private final StaffOrderRepository orders;
    private final UserRepository users;
    private final Clock clock;

    DeliveryOrderService(DeliveryOrderRepository deliveries, StaffOrderRepository orders, UserRepository users,
                         Clock clock) {
        this.deliveries = deliveries;
        this.orders = orders;
        this.users = users;
        this.clock = clock;
    }

    /**
     * One page of the caller's Orders in {@code status}, oldest first; empty with a zero total while the caller is not
     * eligible (D5), and past the end empty with the real total and no page query.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    DeliveryOrderViews.Page page(UUID actorId, String status, int page) {
        if (!eligible(users.findById(actorId))) return new DeliveryOrderViews.Page(List.of(), page, PAGE_SIZE, 0);
        long total = deliveries.count(actorId, status);
        long offset = (long) page * PAGE_SIZE;
        var items = offset >= total ? List.<DeliveryOrderViews.Item>of()
                : deliveries.page(actorId, status, offset, PAGE_SIZE);
        return new DeliveryOrderViews.Page(items, page, PAGE_SIZE, total);
    }

    /**
     * Records that the assignee has the parcel. Outside the caller's visibility (unknown, another assignee, a caller no
     * longer eligible, any status but Ready or Out) is {@link OrderNotFoundException}; a version mismatch, an Order
     * already out and a review that does not permit dispatch are {@link StaleUpdateException}; nothing is written.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    DeliveryOrderViews.Item pickup(UUID orderId, long version, UUID actorId) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        boolean actorEligible = eligible(users.findByIdForShare(actorId));
        var review = orders.reviewState(orderId, locked.contentsRevision());
        switch (DispatchRules.pickup(actorId.equals(locked.deliveryPersonId()), actorEligible, locked.status(),
                locked.version(), version, review)) {
            case NOT_FOUND -> throw new OrderNotFoundException();
            case STALE -> throw new StaleUpdateException();
            case OK -> { }
        }
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markOutForDelivery(orderId, now);
        orders.insertStatusChange(UUID.randomUUID(), orderId, DispatchRules.READY, DispatchRules.OUT, version + 1,
                actorId, now, MDC.get("requestId"), null);
        // As ORDER_PLACED, the SMS channel always exists, so the notice row is written for every Order (OD6).
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_OUT_FOR_DELIVERY", now);
        return deliveries.item(orderId).orElseThrow(OrderNotFoundException::new);
    }

    /**
     * Ticket 41: the assignee records the parcel as handed over. Outside the caller's visibility (unknown, another
     * assignee, a caller no longer eligible, a status outside the assigned set) is {@link OrderNotFoundException}; a
     * version mismatch or any status but Out (also the caller's own replay) is {@link StaleUpdateException}.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    DeliveryOrderViews.Item delivered(UUID orderId, long version, UUID actorId) {
        return outcome(orderId, version, actorId, DispatchRules.DELIVERED, null, "ORDER_DELIVERED");
    }

    /** Ticket 41: the assignee records a failed attempt with the stripped {@code note}; refusals as {@link #delivered}. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    DeliveryOrderViews.Item failed(UUID orderId, long version, String note, UUID actorId) {
        return outcome(orderId, version, actorId, DispatchRules.FAILED, note, "ORDER_DELIVERY_FAILED");
    }

    private DeliveryOrderViews.Item outcome(UUID orderId, long version, UUID actorId, String to, String note,
                                            String eventType) {
        var locked = orders.lockForReview(orderId).orElseThrow(OrderNotFoundException::new);
        boolean actorEligible = eligible(users.findByIdForShare(actorId));
        switch (DispatchRules.outcome(actorId.equals(locked.deliveryPersonId()), actorEligible, locked.status(),
                locked.version(), version)) {
            case NOT_FOUND -> throw new OrderNotFoundException();
            case STALE -> throw new StaleUpdateException();
            case OK -> { }
        }
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (DispatchRules.DELIVERED.equals(to)) orders.markDelivered(orderId);
        else orders.markFailed(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, DispatchRules.OUT, to, version + 1, actorId, now,
                MDC.get("requestId"), note);
        orders.insertOutbox(UUID.randomUUID(), orderId, eventType, now);
        return deliveries.item(orderId).orElseThrow(OrderNotFoundException::new);
    }

    private static boolean eligible(Optional<User> user) {
        return user.map(found -> DispatchRules.eligible(found.role(), found.accountState())).orElse(false);
    }
}
