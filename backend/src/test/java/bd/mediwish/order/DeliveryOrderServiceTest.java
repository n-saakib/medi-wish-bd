package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InOrder;
import org.slf4j.MDC;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 40: the delivery list is empty for an ineligible caller and pages by a {@code long} offset; pickup locks the
 * Order, then the caller, then reads the review state, refuses in D12 order with nothing written, and otherwise writes
 * the Out status, one status change and one outbox row at one time. Ticket 41 U-B4: Delivered and a failed attempt lock
 * the Order, then the caller, refuse in D6 order with nothing written (non-assignee, Moderator, former or ineligible
 * assignee {@code NOT_FOUND}; the assignee on any status but Out {@code STALE}) and otherwise write the status, one
 * status change with the assignee as actor (the note only for a failure) and one outbox row at one time, nothing else.
 */
class DeliveryOrderServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-09T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-09T05:10:02.000001Z");
    private final UUID id = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final DeliveryOrderRepository deliveries = mock(DeliveryOrderRepository.class);
    private final StaffOrderRepository orders = mock(StaffOrderRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final DeliveryOrderService service =
            new DeliveryOrderService(deliveries, orders, users, Clock.fixed(NOW, ZoneOffset.UTC));

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    @Test
    void anIneligibleCallerSeesAnEmptyListWithoutAnyOrderQuery() {
        for (var caller : List.of(Optional.of(user(UserRole.MODERATOR, AccountState.ACTIVE)),
                Optional.of(user(UserRole.ADMIN, AccountState.ACTIVE)),
                Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.CLOSURE_REQUESTED)), Optional.<User>empty())) {
            when(users.findById(actor)).thenReturn(caller);
            assertThat(service.page(actor, "READY_FOR_DELIVERY", 2))
                    .isEqualTo(new DeliveryOrderViews.Page(List.of(), 2, 20, 0));
        }
        verifyNoInteractions(deliveries);
    }

    @Test
    void aPageReadsTheCountThenThePageAndSkipsThePagePastTheEnd() {
        when(users.findById(actor)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.ACTIVE)));
        var item = new DeliveryOrderViews.Item(id, "MW-7K3Q-92XD", 3, "OUT_FOR_DELIVERY", false, "R", "017", "A",
                "Dhaka", List.of(), "67.25", null, false);
        when(deliveries.count(actor, "OUT_FOR_DELIVERY")).thenReturn(23L);
        when(deliveries.page(actor, "OUT_FOR_DELIVERY", 20L, 20)).thenReturn(List.of(item));

        assertThat(service.page(actor, "OUT_FOR_DELIVERY", 1))
                .isEqualTo(new DeliveryOrderViews.Page(List.of(item), 1, 20, 23));
        assertThat(service.page(actor, "OUT_FOR_DELIVERY", 2))
                .isEqualTo(new DeliveryOrderViews.Page(List.of(), 2, 20, 23));
        assertThat(service.page(actor, "OUT_FOR_DELIVERY", 999_999_999).totalItems()).isEqualTo(23);
        verify(deliveries, never()).page(any(), any(), eq(40L), anyInt());
    }

    @Test
    void pickupWritesOutStatusOneChangeAndOneOutboxRowAtOneTime() {
        MDC.put("requestId", "req-40");
        lock("READY_FOR_DELIVERY", 7, 2, actor);
        when(users.findByIdForShare(actor)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
        when(orders.reviewState(id, 2)).thenReturn(ReviewState.APPROVED);
        var item = new DeliveryOrderViews.Item(id, "MW-7K3Q-92XD", 8, "OUT_FOR_DELIVERY", false, "R", "017", "A",
                "Dhaka", List.of(), "67.25", null, false);
        when(deliveries.item(id)).thenReturn(Optional.of(item));

        assertThat(service.pickup(id, 7, actor)).isSameAs(item);

        InOrder order = inOrder(orders, users, deliveries);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(actor);
        order.verify(orders).reviewState(id, 2);
        order.verify(orders).markOutForDelivery(id, STORED);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("READY_FOR_DELIVERY"),
                eq("OUT_FOR_DELIVERY"), eq(8L), eq(actor), eq(STORED), eq("req-40"), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_OUT_FOR_DELIVERY"), eq(STORED));
        order.verify(deliveries).item(id);
    }

    // Ticket 41 U-B4 (D6): pickup, Delivered and failed, whatever the version
    @Test
    void aCommandOutsideTheCallersVisibilityIsNotFoundEvenAtAWrongVersion() {
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        assertPickupNotFound("no such Order", 7);
        assertOutcomesNotFound("no such Order", 8);
        verifyNoInteractions(users);

        var moderator = Optional.of(user(UserRole.MODERATOR, AccountState.ACTIVE));
        var closing = Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.CLOSURE_REQUESTED));
        when(orders.reviewState(any(), anyInt())).thenReturn(ReviewState.NOT_REQUIRED);
        // Pickup: another assignee (even at a wrong version), a status outside Ready and Out, an ineligible caller.
        eligibleCaller();
        lock("READY_FOR_DELIVERY", 7, 1, UUID.randomUUID());
        assertPickupNotFound("another assignee", 6);
        lock("CONFIRMED", 7, 1, null);
        assertPickupNotFound("CONFIRMED", 7);
        lock("CANCELLED", 7, 1, actor);
        assertPickupNotFound("CANCELLED", 7);
        lock("READY_FOR_DELIVERY", 7, 1, actor);
        for (var caller : List.of(moderator, closing, Optional.<User>empty())) {
            when(users.findByIdForShare(actor)).thenReturn(caller);
            assertPickupNotFound("caller " + describe(caller), 7);
        }

        // Delivered and failed: the same, and every status before the assigned ones.
        eligibleCaller();
        lock("OUT_FOR_DELIVERY", 8, 1, UUID.randomUUID()); // another assignee, also a former one after a retry
        assertOutcomesNotFound("another assignee", 8);
        assertOutcomesNotFound("another assignee", 7);
        for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
            lock(status, 8, 1, status.equals("CANCELLED") ? actor : null);
            assertOutcomesNotFound(status, 8);
        }
        lock("OUT_FOR_DELIVERY", 8, 1, actor);
        for (var caller : List.of(moderator, Optional.of(user(UserRole.ADMIN, AccountState.ACTIVE)),
                Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)), closing, Optional.<User>empty())) {
            when(users.findByIdForShare(actor)).thenReturn(caller);
            assertOutcomesNotFound("caller " + describe(caller), 8);
        }
        assertNoOutcomeWritten();
    }

    // Ticket 41 U-B4 (D6): the assignee's own replay and every non-Out assigned status are stale.
    @Test
    void aVisibleButStaleOrBlockedCommandIsStaleAndNothingIsWritten() {
        eligibleCaller();
        lock("READY_FOR_DELIVERY", 7, 1, actor);
        when(orders.reviewState(id, 1)).thenReturn(ReviewState.APPROVED);
        assertPickupStale("older version", 6);
        assertPickupStale("newer version", 8);
        lock("OUT_FOR_DELIVERY", 8, 1, actor);
        assertPickupStale("already out, older version", 7);
        assertPickupStale("already out", 8);
        lock("READY_FOR_DELIVERY", 7, 1, actor);
        for (var review : List.of(ReviewState.PENDING, ReviewState.REJECTED)) {
            when(orders.reviewState(id, 1)).thenReturn(review);
            assertPickupStale("review " + review, 7);
        }

        for (String status : List.of("READY_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED")) {
            lock(status, 9, 1, actor);
            assertOutcomesStale(status, 9);
            assertOutcomesStale(status + ", older version", 8);
        }
        lock("OUT_FOR_DELIVERY", 9, 1, actor);
        assertOutcomesStale("older version", 8);
        assertOutcomesStale("newer version", 10);
        assertNoOutcomeWritten();
    }

    // Ticket 41 U-B4. Ticket 43 U-B5 (D8, AC4): a Cancellation Request never blocks the assignee and neither command reads
    // it (no further call on the orders); the answer is the item the repository builds, so its flag does too (D11).
    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"DELIVERED", "FAILED_DELIVERY"})
    void anOutcomeWritesTheStatusOneChangeAndOneOutboxRowAtOneTimeAndNothingElse(String status) {
        MDC.put("requestId", "req-41");
        lock("OUT_FOR_DELIVERY", 8, 2, actor);
        eligibleCaller();
        var item = item(status, 9);
        when(deliveries.item(id)).thenReturn(Optional.of(item));
        boolean failure = status.equals("FAILED_DELIVERY");

        var answer = failure ? service.failed(id, 8, "Nobody home, phone off.", actor)
                : service.delivered(id, 8, actor);

        assertThat(answer).isSameAs(item);
        InOrder order = inOrder(orders, users, deliveries);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(actor);
        if (failure) order.verify(orders).markFailed(id);
        else order.verify(orders).markDelivered(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("OUT_FOR_DELIVERY"), eq(status), eq(9L),
                eq(actor), eq(STORED), eq("req-41"), failure ? eq("Nobody home, phone off.") : isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id),
                eq(failure ? "ORDER_DELIVERY_FAILED" : "ORDER_DELIVERED"), eq(STORED));
        order.verify(deliveries).item(id);
        verifyNoMoreInteractions(orders);
    }

    private void eligibleCaller() {
        when(users.findByIdForShare(actor)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
    }

    private DeliveryOrderViews.Item item(String status, long version) {
        return new DeliveryOrderViews.Item(id, "MW-7K3Q-92XD", version, status, false, "R", "017", "A", "Dhaka",
                List.of(), "67.25", null, false);
    }

    private void assertOutcomesNotFound(String row, long version) {
        assertThatThrownBy(() -> service.delivered(id, version, actor)).as("delivered, " + row)
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.failed(id, version, "Note", actor)).as("failed, " + row)
                .isInstanceOf(OrderNotFoundException.class);
    }

    private void assertOutcomesStale(String row, long version) {
        assertThatThrownBy(() -> service.delivered(id, version, actor)).as("delivered, " + row)
                .isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.failed(id, version, "Note", actor)).as("failed, " + row)
                .isInstanceOf(StaleUpdateException.class);
    }

    private void assertNoOutcomeWritten() {
        verify(orders, never()).markDelivered(any());
        verify(orders, never()).markFailed(any());
        assertNothingWritten();
    }

    private void lock(String status, long version, int revision, UUID assignee) {
        when(orders.lockForReview(id)).thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(status, version,
                revision, assignee)));
    }

    private void assertPickupNotFound(String row, long version) {
        assertThatThrownBy(() -> service.pickup(id, version, actor)).as("pickup, " + row)
                .isInstanceOf(OrderNotFoundException.class);
    }

    private void assertPickupStale(String row, long version) {
        assertThatThrownBy(() -> service.pickup(id, version, actor)).as("pickup, " + row)
                .isInstanceOf(StaleUpdateException.class);
    }

    private void assertNothingWritten() {
        verify(orders, never()).markOutForDelivery(any(), any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
        verify(deliveries, never()).item(any());
    }

    private static String describe(Optional<User> caller) {
        return caller.map(user -> user.role() + " " + user.accountState()).orElse("unknown");
    }

    private static User user(UserRole role, AccountState state) {
        // Answered without stubbing, so it can be built inside another when(...).
        return mock(User.class, call -> switch (call.getMethod().getName()) {
            case "role" -> role;
            case "accountState" -> state;
            default -> null;
        });
    }
}
