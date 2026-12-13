package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.slf4j.MDC;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 34 U-B2: the queue pages by a {@code long} offset; confirmation refuses every stale or non-{@code PLACED}
 * case before any write and otherwise writes the status, one audit row and, only for a customer with an email, one
 * outbox row, then re-reads the Order. Ticket 37 U-B3: approve and reject lock first, read the review state in a later
 * statement, refuse every non-pending, stale or non-reviewable case with nothing written, and otherwise write their
 * rows with one shared time before re-reading. Ticket 41 U-B3: retry, returned and the staff failed attempt lock first,
 * refuse with nothing written, and otherwise write the status, an assignment row only when a retry changes the
 * assignee, one status change and one outbox row at one time; none touches the dispatched snapshot, money or stock.
 * Ticket 38 U-B5: the support cancellation is allowed from Placed, Confirmed and Ready whatever the cutoff (never read),
 * refused from the other five statuses or at another version with nothing written, stores the reason as the note and
 * writes one {@code ORDER_CANCELLED} row at one time.
 */
class StaffOrderServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-08T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-08T05:10:02.000001Z");
    private final UUID id = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final StaffOrderRepository orders = mock(StaffOrderRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final StaffOrderService service = new StaffOrderService(orders, users, Clock.fixed(NOW, ZoneOffset.UTC));

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    // U-B2
    @Test
    void aQueuePageReadsTheCountThenThePage() {
        var item = StaffOrderViews.QueueItem.of(id, "MW-7K3Q-92XD", STORED, true, "PLACED", ReviewState.NOT_REQUIRED,
                "COD", new BigDecimal("67.25"));
        when(orders.count("PLACED", false, false)).thenReturn(23L);
        when(orders.page("PLACED", false, false, 20L, 20)).thenReturn(List.of(item));

        assertThat(service.queue("PLACED", false, false, 1))
                .isEqualTo(new StaffOrderViews.QueuePage(List.of(item), 1, 20, 23));
        verify(orders).count("PLACED", false, false);
        verify(orders).page("PLACED", false, false, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B3
    @Test
    void theReviewQueuePassesTheReviewFilter() {
        when(orders.count(null, true, false)).thenReturn(1L);
        when(orders.page(null, true, false, 0L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, true, false, 0).totalItems()).isEqualTo(1);
        verify(orders).count(null, true, false);
        verify(orders).page(null, true, false, 0L, 20);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 52 U1
    @Test
    void theFailedMessagesQueuePassesItsFilter() {
        when(orders.count(null, false, true)).thenReturn(21L);
        when(orders.page(null, false, true, 20L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, false, true, 1).totalItems()).isEqualTo(21);
        verify(orders).count(null, false, true);
        verify(orders).page(null, false, true, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aPagePastTheEndSkipsThePageQueryAndTheLastPageDoesNotOverflow() {
        when(orders.count(null, false, false)).thenReturn(20L);
        assertThat(service.queue(null, false, false, 1)).isEqualTo(new StaffOrderViews.QueuePage(List.of(), 1, 20, 20));
        verify(orders, never()).page(any(), anyBoolean(), anyBoolean(), anyLong(), anyInt());

        when(orders.count("CONFIRMED", false, false)).thenReturn(20_000_000_000L);
        when(orders.page("CONFIRMED", false, false, 19_999_999_980L, 20)).thenReturn(List.of());
        assertThat(service.queue("CONFIRMED", false, false, 999_999_999).page()).isEqualTo(999_999_999);
        verify(orders).page("CONFIRMED", false, false, 19_999_999_980L, 20);
    }

    // U-B2
    @Test
    void theDetailIsTheHeaderWithItsLinesAndHistory() {
        stubDetail(0, "PLACED");
        var detail = service.detail(id);
        assertThat(detail.id()).isEqualTo(id);
        assertThat(detail.lines()).hasSize(1);
        assertThat(detail.history()).extracting(StaffOrderViews.HistoryEntry::status).containsExactly("PLACED");

        UUID absent = UUID.randomUUID();
        when(orders.header(absent)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.detail(absent)).isInstanceOf(OrderNotFoundException.class);
        verify(orders, never()).lines(absent);
    }

    // U-B2
    @Test
    void anAbsentOrderIsNotFoundAndNothingIsWritten() {
        when(orders.lockForConfirm(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.confirm(id, 0, actor)).isInstanceOf(OrderNotFoundException.class);
        verify(orders).lockForConfirm(id);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aVersionMismatchOrAnOrderNoLongerPlacedIsStaleAndNothingIsWritten() {
        when(orders.lockForConfirm(id)).thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("PLACED", 1, true)));
        assertThatThrownBy(() -> service.confirm(id, 0, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.confirm(id, 2, actor)).isInstanceOf(StaleUpdateException.class);
        // The current version of an Order that already left PLACED (a retry or a version read after the change).
        when(orders.lockForConfirm(id))
                .thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("CONFIRMED", 1, true)));
        assertThatThrownBy(() -> service.confirm(id, 1, actor)).isInstanceOf(StaleUpdateException.class);
        verify(orders, times(3)).lockForConfirm(id);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void anAccountOrderWithEmailWritesStatusAuditAndOneOutboxRowThenRereads() {
        MDC.put("requestId", "req-34");
        when(orders.lockForConfirm(id)).thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("PLACED", 4, true)));
        stubDetail(5, "CONFIRMED");

        var detail = service.confirm(id, 4, actor);

        assertThat(detail.status()).isEqualTo("CONFIRMED");
        assertThat(detail.version()).isEqualTo(5);
        InOrder order = inOrder(orders);
        order.verify(orders).lockForConfirm(id);
        order.verify(orders).markConfirmed(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("PLACED"), eq("CONFIRMED"), eq(5L),
                eq(actor), eq(STORED), eq("req-34"), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_CONFIRMED"), eq(STORED));
        order.verify(orders).header(id);
        order.verify(orders).lines(id);
        order.verify(orders).history(id);
        order.verify(orders).reviews(id);
        order.verify(orders).assignments(id);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aGuestOrNoEmailOrderGetsNoOutboxRow() {
        when(orders.lockForConfirm(id)).thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("PLACED", 0, false)));
        stubDetail(1, "CONFIRMED");

        service.confirm(id, 0, actor);

        verify(orders).markConfirmed(id);
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("PLACED"), eq("CONFIRMED"), eq(1L), eq(actor),
                eq(STORED), isNull(), isNull());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
    }

    // U-B3
    @Test
    void reviewCommandsOnAnAbsentOrderAreNotFoundAndNothingIsWritten() {
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.approve(id, 0, actor)).isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.reject(id, 0, "Reason", actor)).isInstanceOf(OrderNotFoundException.class);
        verify(orders, times(2)).lockForReview(id);
        verifyNoMoreInteractions(orders);
    }

    // U-B3
    @Test
    void everyRefusedReviewCommandIsStaleAndNothingIsWritten() {
        // Version mismatch, either side.
        lockForReview("PLACED", 3, 1, ReviewState.PENDING);
        assertRefused(2);
        assertRefused(4);
        // A status that can no longer be reviewed.
        lockForReview("CANCELLED", 3, 1, ReviewState.PENDING);
        assertRefused(3);
        // Review not pending: never required, already approved (no withdrawal), already rejected.
        for (var state : List.of(ReviewState.NOT_REQUIRED, ReviewState.APPROVED, ReviewState.REJECTED)) {
            for (var status : List.of("PLACED", "CONFIRMED")) {
                lockForReview(status, 3, 2, state);
                assertRefused(3);
            }
        }
        verify(orders, never()).bumpVersion(any());
        verify(orders, never()).markCancelled(any());
        verify(orders, never()).insertReview(any(), any(), any(), anyInt(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
        verify(orders, never()).header(any());
    }

    // U-B3
    @Test
    void approvalBumpsTheVersionAndRecordsTheLockedRevisionThenRereads() {
        MDC.put("requestId", "req-37");
        for (var status : List.of("PLACED", "CONFIRMED")) {
            lockForReview(status, 4, 2, ReviewState.PENDING);
            stubDetail(5, status);

            assertThat(service.approve(id, 4, actor).version()).isEqualTo(5);

            InOrder order = inOrder(orders);
            order.verify(orders).lockForReview(id);
            order.verify(orders).reviewState(id, 2);
            order.verify(orders).bumpVersion(id);
            order.verify(orders).insertReview(any(UUID.class), eq(id), eq(ReviewState.APPROVED), eq(2), eq(5L),
                    isNull(), eq(actor), eq(STORED), eq("req-37"));
            order.verify(orders).header(id);
            order.verify(orders).lines(id);
            order.verify(orders).history(id);
            order.verify(orders).reviews(id);
            order.verify(orders).assignments(id);
            verifyNoMoreInteractions(orders);
            clearInvocations(orders);
        }
    }

    // U-B3
    @Test
    void rejectionCancelsAndWritesReviewStatusChangeAndOneOutboxRowAtOneTime() {
        MDC.put("requestId", "req-37");
        // Guest and account Orders alike: the lock reads no recipient fact and the outbox row is unconditional.
        for (var status : List.of("PLACED", "CONFIRMED")) {
            lockForReview(status, 6, 1, ReviewState.PENDING);
            stubDetail(7, "CANCELLED");

            assertThat(service.reject(id, 6, "Synthetic reason", actor).status()).isEqualTo("CANCELLED");

            InOrder order = inOrder(orders);
            order.verify(orders).lockForReview(id);
            order.verify(orders).reviewState(id, 1);
            order.verify(orders).markCancelled(id);
            order.verify(orders).insertReview(any(UUID.class), eq(id), eq(ReviewState.REJECTED), eq(1), eq(7L),
                    eq("Synthetic reason"), eq(actor), eq(STORED), eq("req-37"));
            order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq(status), eq("CANCELLED"), eq(7L),
                    eq(actor), eq(STORED), eq("req-37"), isNull());
            order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_REJECTED"), eq(STORED));
            order.verify(orders).header(id);
            order.verify(orders).lines(id);
            order.verify(orders).history(id);
            order.verify(orders).reviews(id);
            order.verify(orders).assignments(id);
            verifyNoMoreInteractions(orders);
            clearInvocations(orders);
        }
    }

    // Ticket 40
    @Test
    void readyLocksTheOrderThenTheTargetAndWritesStatusAssignmentAndChangeAtOneTime() {
        MDC.put("requestId", "req-40");
        var person = UUID.randomUUID();
        lockForReview("CONFIRMED", 4, 1, ReviewState.PENDING);
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
        stubDetail(5, "READY_FOR_DELIVERY");

        assertThat(service.ready(id, 4, person, actor).version()).isEqualTo(5);

        InOrder order = inOrder(orders, users);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(person);
        order.verify(orders).markReady(id, person);
        order.verify(orders).insertAssignment(any(UUID.class), eq(id), eq(person), eq(5L), eq(actor), eq(STORED),
                eq("req-40"));
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("CONFIRMED"), eq("READY_FOR_DELIVERY"),
                eq(5L), eq(actor), eq(STORED), eq("req-40"), isNull());
        order.verify(orders).header(id);
        // Review is not consulted (D6) and no notice is written (OD6).
        verify(orders, never()).reviewState(any(), anyInt());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
    }

    // Ticket 40
    @Test
    void reassignWritesOnlyTheAssigneeAndOneAssignment() {
        var previous = UUID.randomUUID();
        var person = UUID.randomUUID();
        when(orders.lockForReview(id)).thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(
                "READY_FOR_DELIVERY", 6, 1, previous)));
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
        stubDetail(7, "READY_FOR_DELIVERY");

        service.reassign(id, 6, person, actor);

        InOrder order = inOrder(orders, users);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(person);
        order.verify(orders).reassign(id, person);
        order.verify(orders).insertAssignment(any(UUID.class), eq(id), eq(person), eq(7L), eq(actor), eq(STORED),
                isNull());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
    }

    // Ticket 40
    @Test
    void everyRefusedDispatchCommandIsStaleAndNothingIsWritten() {
        var person = UUID.randomUUID();
        // Ineligible, unknown, or the right target for the wrong status or version.
        for (var target : List.of(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)),
                Optional.of(user(UserRole.MODERATOR, AccountState.ACTIVE)),
                Optional.of(user(UserRole.ADMIN, AccountState.ACTIVE)),
                Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.CLOSURE_REQUESTED)),
                Optional.<User>empty())) {
            when(users.findByIdForShare(person)).thenReturn(target);
            lockForReview("CONFIRMED", 3, 1, ReviewState.NOT_REQUIRED);
            assertThatThrownBy(() -> service.ready(id, 3, person, actor)).isInstanceOf(StaleUpdateException.class);
            when(orders.lockForReview(id)).thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(
                    "READY_FOR_DELIVERY", 3, 1, UUID.randomUUID())));
            assertThatThrownBy(() -> service.reassign(id, 3, person, actor)).isInstanceOf(StaleUpdateException.class);
        }
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
        for (String status : List.of("PLACED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "CANCELLED")) {
            lockForReview(status, 3, 1, ReviewState.NOT_REQUIRED);
            assertThatThrownBy(() -> service.ready(id, 3, person, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        lockForReview("CONFIRMED", 3, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.ready(id, 2, person, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.ready(id, 4, person, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.reassign(id, 3, person, actor)).isInstanceOf(StaleUpdateException.class);
        when(orders.lockForReview(id)).thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(
                "READY_FOR_DELIVERY", 3, 1, person)));
        assertThatThrownBy(() -> service.reassign(id, 3, person, actor)).as("same assignee")
                .isInstanceOf(StaleUpdateException.class);

        verify(orders, never()).markReady(any(), any());
        verify(orders, never()).reassign(any(), any());
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).header(any());
    }

    // Ticket 40 implementation review r1 L1
    @Test
    void aStaleVersionOrStatusIsRefusedBeforeTheTargetIsRead() {
        var person = UUID.randomUUID();
        lockForReview("CONFIRMED", 3, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.ready(id, 2, person, actor)).isInstanceOf(StaleUpdateException.class);
        lockForReview("PLACED", 3, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.ready(id, 3, person, actor)).isInstanceOf(StaleUpdateException.class);
        lockForReview("READY_FOR_DELIVERY", 3, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.reassign(id, 2, person, actor)).isInstanceOf(StaleUpdateException.class);
        lockForReview("CONFIRMED", 3, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.reassign(id, 3, person, actor)).isInstanceOf(StaleUpdateException.class);
        verifyNoMoreInteractions(users);
    }

    // Ticket 40
    @Test
    void dispatchCommandsOnAnAbsentOrderAreNotFoundBeforeTheTargetIsRead() {
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.ready(id, 0, UUID.randomUUID(), actor))
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.reassign(id, 0, UUID.randomUUID(), actor))
                .isInstanceOf(OrderNotFoundException.class);
        verifyNoMoreInteractions(users);
    }

    // Ticket 40
    @Test
    void approvalAndRejectionAlsoWorkWhileReady() {
        lockForReview("READY_FOR_DELIVERY", 5, 1, ReviewState.PENDING);
        stubDetail(6, "READY_FOR_DELIVERY");
        assertThat(service.approve(id, 5, actor).version()).isEqualTo(6);
        stubDetail(6, "CANCELLED");
        service.reject(id, 5, "Synthetic reason", actor);
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("READY_FOR_DELIVERY"), eq("CANCELLED"), eq(6L),
                eq(actor), eq(STORED), isNull(), isNull());
    }

    // Ticket 40
    @Test
    void theDeliveryPeopleReadIsLimitedTo200() {
        var people = new StaffOrderViews.DeliveryPeople(List.of(), 0);
        when(orders.deliveryPeople(200)).thenReturn(people);
        assertThat(service.deliveryPeople()).isSameAs(people);
    }

    // Ticket 41 U-B3 (D7, OD4)
    @Test
    void aRetryToAnotherPersonWritesStatusAssignmentChangeAndOneOutboxRowAtOneTime() {
        MDC.put("requestId", "req-41");
        var current = UUID.randomUUID();
        var person = UUID.randomUUID();
        lockAssigned("FAILED_DELIVERY", 8, current);
        eligible(person);
        stubDetail(9, "OUT_FOR_DELIVERY");

        assertThat(service.retry(id, 8, person, actor).status()).isEqualTo("OUT_FOR_DELIVERY");

        InOrder order = inOrder(orders, users);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(person);
        order.verify(orders).markRetry(id, person);
        order.verify(orders).insertAssignment(any(UUID.class), eq(id), eq(person), eq(9L), eq(actor), eq(STORED),
                eq("req-41"));
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("FAILED_DELIVERY"),
                eq("OUT_FOR_DELIVERY"), eq(9L), eq(actor), eq(STORED), eq("req-41"), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_OUT_FOR_DELIVERY"), eq(STORED));
        order.verify(orders).header(id);
        verify(orders, never()).markOutForDelivery(any(), any());
    }

    // Ticket 41 U-B3 (D7)
    @Test
    void aRetryToTheSameEligiblePersonWritesNoAssignmentRow() {
        var person = UUID.randomUUID();
        lockAssigned("FAILED_DELIVERY", 8, person);
        eligible(person);
        stubDetail(9, "OUT_FOR_DELIVERY");

        service.retry(id, 8, person, actor);

        verify(orders).markRetry(id, person);
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("FAILED_DELIVERY"), eq("OUT_FOR_DELIVERY"),
                eq(9L), eq(actor), eq(STORED), isNull(), isNull());
        verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_OUT_FOR_DELIVERY"), eq(STORED));
    }

    // Ticket 41 U-B3 (D8, D16)
    @Test
    void aReturnWritesStatusOneChangeAndOneOutboxRowAndNothingElse() {
        lockAssigned("FAILED_DELIVERY", 8, UUID.randomUUID());
        stubDetail(9, "RETURNED");

        assertThat(service.returned(id, 8, actor).status()).isEqualTo("RETURNED");

        InOrder order = inOrder(orders);
        order.verify(orders).lockForReview(id);
        order.verify(orders).markReturned(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("FAILED_DELIVERY"), eq("RETURNED"),
                eq(9L), eq(actor), eq(STORED), isNull(), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_RETURNED"), eq(STORED));
        verifyNoMoreInteractions(users);
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).markRetry(any(), any());
    }

    // Ticket 41 U-B3 (OD3)
    @Test
    void staffRecordAFailedAttemptOnlyForAnIneligibleAssignee() {
        var assignee = UUID.randomUUID();
        lockAssigned("OUT_FOR_DELIVERY", 8, assignee);
        when(users.findByIdForShare(assignee)).thenReturn(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)));
        stubDetail(9, "FAILED_DELIVERY");

        service.recordFailed(id, 8, "Assignee left; parcel recovered by store.", actor);

        InOrder order = inOrder(orders, users);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(assignee);
        order.verify(orders).markFailed(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("OUT_FOR_DELIVERY"),
                eq("FAILED_DELIVERY"), eq(9L), eq(actor), eq(STORED), isNull(),
                eq("Assignee left; parcel recovered by store."));
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_DELIVERY_FAILED"), eq(STORED));
    }

    // Ticket 41 U-B3: each refusal writes nothing.
    @Test
    void everyRefusedOutcomeCommandIsStaleAndNothingIsWritten() {
        var assignee = UUID.randomUUID();
        var person = UUID.randomUUID();
        // Retry: ineligible or unknown target (also the ineligible current assignee), wrong version or status.
        lockAssigned("FAILED_DELIVERY", 8, assignee);
        for (var target : List.of(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)),
                Optional.of(user(UserRole.MODERATOR, AccountState.ACTIVE)),
                Optional.of(user(UserRole.ADMIN, AccountState.ACTIVE)),
                Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.CLOSURE_REQUESTED)),
                Optional.<User>empty())) {
            when(users.findByIdForShare(person)).thenReturn(target);
            when(users.findByIdForShare(assignee)).thenReturn(target);
            assertThatThrownBy(() -> service.retry(id, 8, person, actor)).isInstanceOf(StaleUpdateException.class);
            assertThatThrownBy(() -> service.retry(id, 8, assignee, actor)).isInstanceOf(StaleUpdateException.class);
        }
        eligible(person);
        assertThatThrownBy(() -> service.retry(id, 7, person, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.returned(id, 9, actor)).isInstanceOf(StaleUpdateException.class);
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED",
                "RETURNED", "CANCELLED")) {
            lockAssigned(status, 8, assignee);
            assertThatThrownBy(() -> service.retry(id, 8, person, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
            assertThatThrownBy(() -> service.returned(id, 8, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        // Staff failed: an eligible assignee, a wrong version, any status but Out.
        eligible(assignee);
        lockAssigned("OUT_FOR_DELIVERY", 8, assignee);
        assertThatThrownBy(() -> service.recordFailed(id, 8, "Note", actor)).isInstanceOf(StaleUpdateException.class);
        when(users.findByIdForShare(assignee)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.recordFailed(id, 7, "Note", actor)).isInstanceOf(StaleUpdateException.class);
        for (String status : List.of("READY_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED")) {
            lockAssigned(status, 8, assignee);
            assertThatThrownBy(() -> service.recordFailed(id, 8, "Note", actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        // An absent Order is not found before any user is read.
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        clearInvocations(users);
        assertThatThrownBy(() -> service.retry(id, 8, person, actor)).isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.returned(id, 8, actor)).isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.recordFailed(id, 8, "Note", actor))
                .isInstanceOf(OrderNotFoundException.class);
        verifyNoMoreInteractions(users);

        verify(orders, never()).markRetry(any(), any());
        verify(orders, never()).markReturned(any());
        verify(orders, never()).markFailed(any());
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
        verify(orders, never()).header(any());
    }

    // Ticket 41: a stale version or status is refused before any users row is read (as ready).
    @Test
    void aStaleOutcomeCommandIsRefusedBeforeAnyUserIsRead() {
        var person = UUID.randomUUID();
        lockAssigned("FAILED_DELIVERY", 8, person);
        assertThatThrownBy(() -> service.retry(id, 7, person, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.recordFailed(id, 8, "Note", actor)).isInstanceOf(StaleUpdateException.class);
        lockAssigned("OUT_FOR_DELIVERY", 8, person);
        assertThatThrownBy(() -> service.retry(id, 8, person, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.recordFailed(id, 7, "Note", actor)).isInstanceOf(StaleUpdateException.class);
        verifyNoMoreInteractions(users);
    }

    private void lockAssigned(String status, long version, UUID assignee) {
        when(orders.lockForReview(id))
                .thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(status, version, 1, assignee)));
    }

    private void eligible(UUID person) {
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
                AccountState.ACTIVE)));
    }

    private static User user(UserRole role, AccountState state) {
        // Answered without stubbing, so it can be built inside another when(...).
        return mock(User.class, call -> switch (call.getMethod().getName()) {
            case "role" -> role;
            case "accountState" -> state;
            default -> null;
        });
    }

    // Ticket 38 U-B5 (D4, D10, D11)
    @Test
    void aSupportCancellationWritesTheReasonAndOneCancelledRowAtOneTime() {
        MDC.put("requestId", "req-38");
        for (var status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY")) {
            lockForReview(status, 6, 1, ReviewState.PENDING);
            stubDetail(7, "CANCELLED");

            assertThat(service.cancel(id, 6, "Customer called; duplicate order", actor).status())
                    .isEqualTo("CANCELLED");

            InOrder order = inOrder(orders);
            order.verify(orders).lockForReview(id);
            order.verify(orders).markCancelled(id);
            order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq(status), eq("CANCELLED"), eq(7L),
                    eq(actor), eq(STORED), eq("req-38"), eq("Customer called; duplicate order"));
            order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_CANCELLED"), eq(STORED));
            order.verify(orders).header(id);
            order.verify(orders).lines(id);
            order.verify(orders).history(id);
            order.verify(orders).reviews(id);
            order.verify(orders).assignments(id);
            verifyNoMoreInteractions(orders);
            verifyNoMoreInteractions(users);
            clearInvocations(orders);
        }
    }

    // Ticket 38 U-B5 (D4, D5)
    @Test
    void aSupportCancellationFromAnyOtherStatusOrVersionIsStaleWithNothingWritten() {
        for (var status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED")) {
            lockForReview(status, 6, 1, ReviewState.NOT_REQUIRED);
            assertThatThrownBy(() -> service.cancel(id, 6, "Reason", actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.cancel(id, 5, "Reason", actor)).isInstanceOf(StaleUpdateException.class);
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.cancel(id, 6, "Reason", actor)).isInstanceOf(OrderNotFoundException.class);
        verify(orders, never()).markCancelled(any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
    }

    // Ticket 38 U-B5: the database allows a CANCELLED row without a note, so the service requires the reason.
    @Test
    void aSupportCancellationNeverWritesANullOrBlankReason() {
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        for (String reason : new String[] {null, "", "  \n"}) {
            assertThatThrownBy(() -> service.cancel(id, 6, reason, actor))
                    .isInstanceOf(InvalidRequestException.class);
        }
        verify(orders, never()).lockForReview(any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
    }

    private void lockForReview(String status, long version, int revision, ReviewState state) {
        when(orders.lockForReview(id))
                .thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(status, version, revision, null)));
        when(orders.reviewState(id, revision)).thenReturn(state);
    }

    private void assertRefused(long version) {
        assertThatThrownBy(() -> service.approve(id, version, actor)).isInstanceOf(StaleUpdateException.class);
        assertThatThrownBy(() -> service.reject(id, version, "Reason", actor)).isInstanceOf(StaleUpdateException.class);
    }

    private void stubDetail(long version, String status) {
        var header = new StaffOrderViews.Header(id, "MW-7K3Q-92XD", version, true, status, "COD", STORED,
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Recipient", "01711111111", "House 4", "Dhaka"), 1, 1, null);
        when(orders.header(id)).thenReturn(Optional.of(header));
        when(orders.lines(id)).thenReturn(List.of(StaffOrderViews.OrderLine.of("Napa", null, "Strip", 2,
                new BigDecimal("25.00"), new BigDecimal("50.00"), false)));
        when(orders.history(id)).thenReturn(List.of());
        when(orders.reviews(id)).thenReturn(List.of());
        when(orders.assignments(id)).thenReturn(List.of());
    }
}
