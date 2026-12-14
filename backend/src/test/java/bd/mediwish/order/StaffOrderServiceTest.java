package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.slf4j.MDC;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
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
 * Ticket 42 U-B3: the Cash to record filter is passed through; record and void follow the check order of C7 (lock,
 * active collection in a later statement, stale, then the time bounds and the note rule against the one {@code now}
 * stored as the record time), write nothing on refusal, and otherwise write one row or the void columns and the
 * version bump only. Ticket 38 U-B5: the support cancellation is allowed from Placed, Confirmed and Ready whatever the
 * cutoff (never read), refused from the other five statuses or at another version with nothing written, stores the
 * reason as the note and writes one {@code ORDER_CANCELLED} row at one time. Ticket 39 U-B5: a revision locks, reads
 * the clock and then the inputs, refuses a stale state, the cap, a missing Order and a bad change with nothing written,
 * and otherwise writes one revision, its snapshot, the counters and one {@code ORDER_REVISED} row at one time; the
 * collection reads its payable after the lock. Ticket 35 U-B3: the Refunds filter is passed through; a record above the
 * payable total opens a pending excess request unless one is open; a void refuses an approved obligation and withdraws
 * only a pending excess request; a refund review locks, refuses the own Order (OD13), a stale version and no pending
 * request, then the D19 bounds (floor OD23, cap), each with nothing written, and otherwise writes one decision, one
 * bump and one intent at one instant (a rejection may then open the deferred excess request, OD21). Ticket 43 U-B4: a
 * Cancellation Request and a coordination note lock, read the request state in a later statement, then the clock, refuse
 * with nothing written and otherwise write one insert-only row and the version bump (never a status, status change,
 * outbox row, money, line, review or assignment); Returned from Out reads the request and writes the Returned status
 * change from Out only with one (Failed reads none); the detail reads the notes only for an Order with a request.
 */
class StaffOrderServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-08T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-08T05:10:02.000001Z");
    /** Ticket 42: the pickup time of a Delivered Order and its payable total (the stubbed summary total). */
    private static final Instant PICKUP = Instant.parse("2026-12-08T04:05:42.5Z");
    private static final BigDecimal PAYABLE = new BigDecimal("67.25");
    private final UUID id = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final StaffOrderRepository orders = mock(StaffOrderRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final CodCollectionRepository collections = mock(CodCollectionRepository.class);
    private final RefundRequestRepository refunds = mock(RefundRequestRepository.class);
    private final StaffOrderService service = new StaffOrderService(orders, collections, refunds, users,
            Clock.fixed(NOW, ZoneOffset.UTC));

    /** Ticket 36: no Refund recorded unless a test says so (R = 0). */
    @BeforeEach
    void noRefundsRecorded() {
        when(refunds.completedSum(any())).thenReturn(new BigDecimal("0.00"));
    }

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    // U-B2
    @Test
    void aQueuePageReadsTheCountThenThePage() {
        var item = StaffOrderViews.QueueItem.of(id, "MW-7K3Q-92XD", STORED, true, "PLACED", false,
                ReviewState.NOT_REQUIRED, "COD", new BigDecimal("67.25"));
        when(orders.count("PLACED", false, false, false, null)).thenReturn(23L);
        when(orders.page("PLACED", false, false, false, null, 20L, 20)).thenReturn(List.of(item));

        assertThat(service.queue("PLACED", false, false, false, null, 1))
                .isEqualTo(new StaffOrderViews.QueuePage(List.of(item), 1, 20, 23));
        verify(orders).count("PLACED", false, false, false, null);
        verify(orders).page("PLACED", false, false, false, null, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B3
    @Test
    void theReviewQueuePassesTheReviewFilter() {
        when(orders.count(null, true, false, false, null)).thenReturn(1L);
        when(orders.page(null, true, false, false, null, 0L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, true, false, false, null, 0).totalItems()).isEqualTo(1);
        verify(orders).count(null, true, false, false, null);
        verify(orders).page(null, true, false, false, null, 0L, 20);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 42 U-B3 (D14)
    @Test
    void theCashToRecordQueuePassesTheCollectionFilter() {
        when(orders.count(null, false, true, false, null)).thenReturn(1L);
        when(orders.page(null, false, true, false, null, 0L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, false, true, false, null, 0).totalItems()).isEqualTo(1);
        verify(orders).count(null, false, true, false, null);
        verify(orders).page(null, false, true, false, null, 0L, 20);
    }

    // Ticket 52 U1
    @Test
    void theFailedMessagesQueuePassesItsFilter() {
        when(orders.count(null, false, false, true, null)).thenReturn(21L);
        when(orders.page(null, false, false, true, null, 20L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, false, false, true, null, 1).totalItems()).isEqualTo(21);
        verify(orders).count(null, false, false, true, null);
        verify(orders).page(null, false, false, true, null, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aPagePastTheEndSkipsThePageQueryAndTheLastPageDoesNotOverflow() {
        when(orders.count(null, false, false, false, null)).thenReturn(20L);
        assertThat(service.queue(null, false, false, false, null, 1)).isEqualTo(new StaffOrderViews.QueuePage(List.of(), 1, 20, 20));
        verify(orders, never()).page(any(), anyBoolean(), anyBoolean(), anyBoolean(), any(), anyLong(), anyInt());

        when(orders.count("CONFIRMED", false, false, false, null)).thenReturn(20_000_000_000L);
        when(orders.page("CONFIRMED", false, false, false, null, 19_999_999_980L, 20)).thenReturn(List.of());
        assertThat(service.queue("CONFIRMED", false, false, false, null, 999_999_999).page()).isEqualTo(999_999_999);
        verify(orders).page("CONFIRMED", false, false, false, null, 19_999_999_980L, 20);
    }

    // U-B2
    @Test
    void theDetailIsTheHeaderWithItsLinesAndHistory() {
        stubDetail(0, "PLACED");
        var detail = service.detail(id, actor);
        assertThat(detail.id()).isEqualTo(id);
        assertThat(detail.lines()).hasSize(1);
        assertThat(detail.history()).extracting(StaffOrderViews.HistoryEntry::status).containsExactly("PLACED");

        UUID absent = UUID.randomUUID();
        when(orders.header(absent)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.detail(absent, actor)).isInstanceOf(OrderNotFoundException.class);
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
        order.verify(orders).revisions(id);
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
            order.verify(orders).revisions(id);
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
            order.verify(orders).revisions(id);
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
        // Ticket 43 U-B4: a Failed return costs no request read.
        verify(orders, never()).cancellationRequested(any());
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).markRetry(any(), any());
    }

    // Ticket 43 U-B4 (D7): Out with a request returns from Out, reading the request after the lock, nothing else.
    @Test
    void aReturnFromOutWithARequestWritesFromOutAndOneOutboxRowAndNoMoney() {
        MDC.put("requestId", "req-43");
        lockAssigned("OUT_FOR_DELIVERY", 8, UUID.randomUUID());
        when(orders.cancellationRequested(id)).thenReturn(true);
        stubDetail(9, "RETURNED");

        assertThat(service.returned(id, 8, actor).status()).isEqualTo("RETURNED");

        InOrder order = inOrder(orders);
        order.verify(orders).lockForReview(id);
        order.verify(orders).cancellationRequested(id);
        order.verify(orders).markReturned(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("OUT_FOR_DELIVERY"), eq("RETURNED"),
                eq(9L), eq(actor), eq(STORED), eq("req-43"), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_RETURNED"), eq(STORED));
        verifyNoMoreInteractions(users);
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).markRetry(any(), any());
        verify(orders, never()).insertCancellationRequest(any(), any(), any(), any(), anyLong(), any(), any(), any());
    }

    // Ticket 43 U-B4 (D7, 41 OD6 kept): Out without a request is refused, and only Out reads the request.
    @Test
    void aReturnFromOutWithoutARequestIsStaleAndOnlyOutReadsTheRequest() {
        lockAssigned("OUT_FOR_DELIVERY", 8, UUID.randomUUID());
        when(orders.cancellationRequested(id)).thenReturn(false);
        assertThatThrownBy(() -> service.returned(id, 8, actor)).isInstanceOf(StaleUpdateException.class);
        // A stale version at Out still reads the request first, then refuses.
        when(orders.cancellationRequested(id)).thenReturn(true);
        assertThatThrownBy(() -> service.returned(id, 7, actor)).isInstanceOf(StaleUpdateException.class);
        verify(orders, times(2)).cancellationRequested(id);
        verify(orders, never()).markReturned(any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());

        // Failed and every other status cost no extra statement, even when a request exists.
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED",
                "RETURNED", "CANCELLED")) {
            lockAssigned(status, 8, UUID.randomUUID());
            assertThatThrownBy(() -> service.returned(id, 9, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        verify(orders, times(2)).cancellationRequested(id);
    }

    // Ticket 43 U-B4 (D3, D4): lock, then the request read, then the clock; one row and one bump, nothing else.
    @Test
    void aCancellationRequestWritesOneRowAndTheVersionBumpAndNothingElse() {
        MDC.put("requestId", "req-43");
        for (var reason : CancellationRules.Reason.values()) {
            for (String status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY")) {
                clearInvocations(orders);
                lockAssigned(status, 8, UUID.randomUUID());
                when(orders.cancellationRequested(id)).thenReturn(false);
                stubDetail(9, status);

                var detail = service.recordCancellationRequest(id,
                        new StaffOrderRequests.RequestCancellation(8, reason, "Customer called 10:05"), actor);

                assertThat(detail.status()).as(status).isEqualTo(status);
                InOrder order = inOrder(orders);
                order.verify(orders).lockForReview(id);
                order.verify(orders).cancellationRequested(id);
                order.verify(orders).insertCancellationRequest(any(UUID.class), eq(id), eq(reason),
                        eq("Customer called 10:05"), eq(9L), eq(actor), eq(STORED), eq("req-43"));
                order.verify(orders).bumpVersion(id);
                order.verify(orders).header(id);
                verify(orders, never()).markReturned(any());
                verify(orders, never()).markFailed(any());
                verify(orders, never()).markDelivered(any());
                verify(orders, never()).markCancelled(any());
                verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(),
                        any());
                verify(orders, never()).insertOutbox(any(), any(), any(), any());
                verify(orders, never()).insertCancellationNote(any(), any(), any(), anyLong(), any(), any(), any());
            }
        }
        verifyNoMoreInteractions(users);
    }

    // Ticket 43 U-B4 (D3, D19): the lock comes first, then the state read, then the clock, then the writes.
    @Test
    void aCancellationRequestAndANoteReadTheClockAfterTheLockAndTheStateRead() {
        var clock = mock(Clock.class);
        when(clock.instant()).thenReturn(NOW);
        var timed = new StaffOrderService(orders, collections, refunds, users, clock);

        lockAssigned("OUT_FOR_DELIVERY", 8, UUID.randomUUID());
        when(orders.cancellationRequested(id)).thenReturn(false);
        stubDetail(9, "OUT_FOR_DELIVERY");
        timed.recordCancellationRequest(id,
                new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.STORE_CAUSED, "Note"), actor);
        InOrder request = inOrder(orders, clock);
        request.verify(orders).lockForReview(id);
        request.verify(orders).cancellationRequested(id);
        request.verify(clock).instant();
        request.verify(orders).insertCancellationRequest(any(UUID.class), eq(id), any(), eq("Note"), eq(9L),
                eq(actor), eq(STORED), any());

        clearInvocations(orders, clock);
        lockAssigned("OUT_FOR_DELIVERY", 10, UUID.randomUUID());
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 1));
        stubDetail(11, "OUT_FOR_DELIVERY");
        timed.addCoordinationNote(id, new StaffOrderRequests.CoordinationNote(10, "Note"), actor);
        InOrder note = inOrder(orders, clock);
        note.verify(orders).lockForReview(id);
        note.verify(orders).cancellationNoteState(id);
        note.verify(clock).instant();
        note.verify(orders).insertCancellationNote(any(UUID.class), eq(id), eq("Note"), eq(11L), eq(actor),
                eq(STORED), any());
    }

    // Ticket 43 U-B4 (D3): every refusal is stale or not found, with nothing written.
    @Test
    void everyRefusedCancellationRequestIsStaleOrNotFoundAndNothingIsWritten() {
        var request = new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.STORE_CAUSED, "Note");
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "DELIVERED", "RETURNED",
                "CANCELLED")) {
            lockAssigned(status, 8, UUID.randomUUID());
            when(orders.cancellationRequested(id)).thenReturn(false);
            assertThatThrownBy(() -> service.recordCancellationRequest(id, request, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        for (String status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY")) {
            lockAssigned(status, 9, UUID.randomUUID());
            when(orders.cancellationRequested(id)).thenReturn(false);
            assertThatThrownBy(() -> service.recordCancellationRequest(id, request, actor)).as(status + " stale")
                    .isInstanceOf(StaleUpdateException.class);
            lockAssigned(status, 8, UUID.randomUUID());
            when(orders.cancellationRequested(id)).thenReturn(true);
            assertThatThrownBy(() -> service.recordCancellationRequest(id, request, actor))
                    .as(status + " second request").isInstanceOf(StaleUpdateException.class);
        }
        verify(orders, never()).insertCancellationRequest(any(), any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).bumpVersion(any());
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        clearInvocations(orders);
        assertThatThrownBy(() -> service.recordCancellationRequest(id, request, actor))
                .isInstanceOf(OrderNotFoundException.class);
        verify(orders).lockForReview(id);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 43 U-B4 (D19): one note row and the bump at the request's open state; the state read follows the lock.
    @Test
    void aCoordinationNoteWritesOneRowAndTheVersionBumpAndNothingElse() {
        MDC.put("requestId", "req-43");
        for (String status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY")) {
            clearInvocations(orders);
            lockAssigned(status, 10, UUID.randomUUID());
            when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 19));
            stubDetail(11, status);

            service.addCoordinationNote(id, new StaffOrderRequests.CoordinationNote(10, "Called dp.rafiq 10:10"),
                    actor);

            InOrder order = inOrder(orders);
            order.verify(orders).lockForReview(id);
            order.verify(orders).cancellationNoteState(id);
            order.verify(orders).insertCancellationNote(any(UUID.class), eq(id), eq("Called dp.rafiq 10:10"),
                    eq(11L), eq(actor), eq(STORED), eq("req-43"));
            order.verify(orders).bumpVersion(id);
            verify(orders, never()).insertCancellationRequest(any(), any(), any(), any(), anyLong(), any(), any(),
                    any());
            verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(),
                    any());
            verify(orders, never()).insertOutbox(any(), any(), any(), any());
        }
    }

    // Ticket 43 U-B4 (D19): no request, a settled request, the 21st note and a stale version are refused.
    @Test
    void everyRefusedCoordinationNoteIsStaleOrNotFoundAndNothingIsWritten() {
        var note = new StaffOrderRequests.CoordinationNote(10, "Note");
        lockAssigned("OUT_FOR_DELIVERY", 10, UUID.randomUUID());
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(false, 0));
        assertThatThrownBy(() -> service.addCoordinationNote(id, note, actor)).isInstanceOf(StaleUpdateException.class);
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 20));
        assertThatThrownBy(() -> service.addCoordinationNote(id, note, actor)).isInstanceOf(StaleUpdateException.class);
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 1));
        assertThatThrownBy(() -> service.addCoordinationNote(id,
                new StaffOrderRequests.CoordinationNote(9, "Note"), actor)).isInstanceOf(StaleUpdateException.class);
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "DELIVERED", "RETURNED",
                "CANCELLED")) {
            lockAssigned(status, 10, UUID.randomUUID());
            assertThatThrownBy(() -> service.addCoordinationNote(id, note, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        verify(orders, never()).insertCancellationNote(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).bumpVersion(any());
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        clearInvocations(orders);
        assertThatThrownBy(() -> service.addCoordinationNote(id, note, actor))
                .isInstanceOf(OrderNotFoundException.class);
        verify(orders).lockForReview(id);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 43 U-B4 (D10): the notes are one more statement, only for an Order that has a request.
    @Test
    void theDetailReadsTheNotesOnlyForAnOrderWithARequest() {
        stubDetail(9, "OUT_FOR_DELIVERY");
        assertThat(service.detail(id, actor).cancellationRequest()).isNull();
        verify(orders, never()).cancellationNotes(any());

        var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Customer called", STORED, "mod1",
                "OUT_FOR_DELIVERY");
        stubDetail(9, "OUT_FOR_DELIVERY", null, request);
        var note = StaffOrderViews.CoordinationNoteEntry.of("Called", STORED, "mod1");
        when(orders.cancellationNotes(id)).thenReturn(List.of(note));
        var detail = service.detail(id, actor);
        assertThat(detail.cancellationRequest().notes()).containsExactly(note);
        assertThat(detail.cancellationRequest().outcome()).isNull();
        verify(orders, times(1)).cancellationNotes(id);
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

    // Ticket 42 U-B3 (C7, D9, D17): record writes one row and the version bump at one instant, nothing else
    @Test
    void aRecordWritesOneCollectionRowAndTheVersionBumpThenRereads() {
        MDC.put("requestId", "req-42");
        lockForCollection("DELIVERED", 12, null);
        stubDetail(13, "DELIVERED");
        Instant at = PICKUP.plusSeconds(600);

        var detail = service.recordCollection(id, 12, new BigDecimal("67.25"), at, null, actor);

        assertThat(detail.status()).isEqualTo("DELIVERED");
        InOrder order = inOrder(orders, collections, refunds);
        order.verify(orders).lockForCollection(id);
        order.verify(collections).active(id);
        order.verify(orders).bumpVersion(id);
        order.verify(collections).insert(any(UUID.class), eq(id), eq(new BigDecimal("67.25")), eq(at), isNull(),
                eq(13L), eq(actor), eq(STORED), eq("req-42"));
        order.verify(orders).header(id);
        order.verify(collections).list(id);
        order.verify(refunds).list(id);
        // Ticket 35: no excess, so the open request is not read and no request opens.
        verify(refunds, never()).open(any());
        verifyNoRefundWritten();
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
        verify(orders, never()).markDelivered(any());
        verify(collections, never()).voidActive(any(), anyLong(), any(), any(), any());
        verifyNoMoreInteractions(users);
    }

    // Ticket 42 U-B3 (D3, D4, C7): stale or wrong state beats every time and note refusal; nothing is written
    @Test
    void aStaleRecordIsRefusedBeforeTheTimeAndNoteRulesAndWritesNothing() {
        Instant future = NOW.plusSeconds(60);
        Instant early = PICKUP.minusSeconds(120);
        var differs = new BigDecimal("60.00");
        lockForCollection("DELIVERED", 12, null);
        for (long stale : new long[] {11, 13}) {
            assertRecordRefused(stale, differs, future, StaleUpdateException.class);
            assertRecordRefused(stale, differs, early, StaleUpdateException.class);
        }
        lockForCollection("DELIVERED", 12, new BigDecimal("67.25"));
        assertRecordRefused(12, PAYABLE, PICKUP, StaleUpdateException.class);
        for (String status : new String[] {"PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
                "FAILED_DELIVERY", "RETURNED", "CANCELLED"}) {
            Instant dispatched = status.equals("PLACED") || status.equals("CONFIRMED") ? null : PICKUP;
            when(orders.lockForCollection(id)).thenReturn(Optional.of(
                    new StaffOrderRepository.CollectionLock(status, 12, dispatched)));
            when(collections.active(id)).thenReturn(null);
            assertRecordRefused(12, differs, future, StaleUpdateException.class);
        }
        verifyNothingWritten();
    }

    // Ticket 42 U-B3 (D6, D7, OD3, OD5): time bounds and the note rule after the lock, against the one now
    @Test
    void theTimeBoundsAndTheNoteRuleAreCheckedAfterTheLockAndWriteNothing() {
        lockForCollection("DELIVERED", 12, null);
        Instant floor = PICKUP.truncatedTo(ChronoUnit.MINUTES);
        assertRecordRefused(12, PAYABLE, floor.minusNanos(1000), InvalidRequestException.class);
        assertRecordRefused(12, PAYABLE, STORED.plusNanos(1000), InvalidRequestException.class);
        for (String sent : new String[] {"67.24", "67.26", "672.50"}) {
            assertRecordRefused(12, new BigDecimal(sent), PICKUP, InvalidRequestException.class);
        }
        verifyNothingWritten();

        stubDetail(13, "DELIVERED");
        service.recordCollection(id, 12, new BigDecimal("67.25"), floor, null, actor);
        service.recordCollection(id, 12, new BigDecimal("67.250"), STORED, null, actor);
        service.recordCollection(id, 12, new BigDecimal("60.00"), STORED, "Short by 7.25", actor);
        verify(collections, times(3)).insert(any(UUID.class), eq(id), any(), any(), any(), eq(13L), eq(actor),
                eq(STORED), isNull());
    }

    // Ticket 42 U-B3 (D8, OD6): void sets the void columns once with version + 1; refusals write nothing
    @Test
    void aVoidSetsTheVoidColumnsAndBumpsTheVersionOrIsStale() {
        lockForCollection("DELIVERED", 13, null);
        assertThatThrownBy(() -> service.voidCollection(id, 13, "Reason", actor))
                .isInstanceOf(StaleUpdateException.class);
        lockForCollection("DELIVERED", 13, new BigDecimal("67.25"));
        for (long stale : new long[] {12, 14}) {
            assertThatThrownBy(() -> service.voidCollection(id, stale, "Reason", actor))
                    .isInstanceOf(StaleUpdateException.class);
        }
        verifyNothingWritten();

        stubDetail(14, "DELIVERED");
        service.voidCollection(id, 13, "Typed the wrong amount.", actor);
        InOrder order = inOrder(orders, collections);
        order.verify(orders).lockForCollection(id);
        order.verify(collections).active(id);
        order.verify(orders).bumpVersion(id);
        order.verify(collections).voidActive(id, 14L, actor, STORED, "Typed the wrong amount.");
        order.verify(orders).header(id);
        verify(collections, never()).insert(any(), any(), any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
    }

    // Ticket 42 U-B3 (K5): after a void no collection is active, so a new record is accepted
    @Test
    void aRecordAfterAVoidIsAccepted() {
        lockForCollection("DELIVERED", 14, null);
        stubDetail(15, "DELIVERED");
        service.recordCollection(id, 14, new BigDecimal("71.25"), PICKUP, "Customer gave 71.25", actor);
        verify(collections).insert(any(UUID.class), eq(id), eq(new BigDecimal("71.25")), eq(PICKUP),
                eq("Customer gave 71.25"), eq(15L), eq(actor), eq(STORED), isNull());
    }

    // Ticket 42 U-B3: an unknown Order is not found before the active collection is read
    @Test
    void anUnknownOrderIsNotFoundForBothCommands() {
        when(orders.lockForCollection(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.recordCollection(id, 0, PAYABLE, PICKUP, null, actor))
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.voidCollection(id, 0, "Reason", actor))
                .isInstanceOf(OrderNotFoundException.class);
        verifyNoMoreInteractions(collections);
        verify(orders, never()).bumpVersion(any());
    }

    // Ticket 42 D18 as changed by Ticket 39 C4: the lock holds the Order's own columns only, never an amount
    @Test
    void theCollectionLockTextFormHoldsNoAmount() {
        var lock = new StaffOrderRepository.CollectionLock("DELIVERED", 12, PICKUP);
        assertThat(lock.toString()).isEqualTo("CollectionLock[status=DELIVERED, version=12, dispatchedAt=" + PICKUP + "]")
                .doesNotContain("67.25");
    }

    // Ticket 35 U-B3 (A5)
    @Test
    void theRefundsQueuePassesItsFilter() {
        when(orders.count(null, false, false, false, "PENDING")).thenReturn(21L);
        when(orders.page(null, false, false, false, "PENDING", 20L, 20)).thenReturn(List.of());
        assertThat(service.queue(null, false, false, false, "PENDING", 1).totalItems()).isEqualTo(21);
        verify(orders).count(null, false, false, false, "PENDING");
        verify(orders).page(null, false, false, false, "PENDING", 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 35 U-B3 (D14, OD11, OD12, OD18): the excess request opens with the collection, without an intent
    @Test
    void aRecordAboveTheTotalOpensAnExcessRequestUnlessOneIsOpen() {
        MDC.put("requestId", "req-35");
        lockForCollection("DELIVERED", 12, null);
        stubDetail(13, "DELIVERED");
        service.recordCollection(id, 12, new BigDecimal("316.00"), PICKUP, "Paid extra", actor);
        InOrder order = inOrder(orders, collections, refunds);
        order.verify(orders).bumpVersion(id);
        order.verify(collections).insert(any(UUID.class), eq(id), eq(new BigDecimal("316.00")), eq(PICKUP), eq("Paid extra"),
                eq(13L), eq(actor), eq(STORED), eq("req-35"));
        order.verify(refunds).open(id);
        order.verify(refunds).insertExcess(any(UUID.class), eq(id), eq(new BigDecimal("248.75")), eq(STORED), eq(13L),
                eq("req-35"));
        order.verify(orders).header(id);
        verify(refunds, never()).insertOutbox(any(), any(), any(), any(), any());

        clearInvocations(refunds);
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "1040.00")));
        service.recordCollection(id, 12, new BigDecimal("316.00"), PICKUP, "Paid extra", actor);
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());
    }

    // Ticket 35 U-B3 (section 5.1, OD16, OD17): void refuses an approved obligation, withdraws only an excess request
    @Test
    void aVoidRefusesAnApprovedObligationAndWithdrawsOnlyAPendingExcessRequest() {
        lockForCollection("DELIVERED", 13, new BigDecimal("316.00"));
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(UUID.randomUUID(),
                RefundRules.CUSTOMER, RefundRules.APPROVED, new BigDecimal("316.00"), new BigDecimal("200.00"))));
        assertThatThrownBy(() -> service.voidCollection(id, 13, "Reason", actor))
                .isInstanceOf(InvalidRequestException.class);
        verifyNothingWritten();

        stubDetail(14, "DELIVERED");
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.EXCESS, "248.75")));
        service.voidCollection(id, 13, "Typed the wrong amount.", actor);
        InOrder order = inOrder(orders, collections, refunds);
        order.verify(refunds).open(id);
        order.verify(orders).bumpVersion(id);
        order.verify(refunds).withdrawPending(id, actor, STORED, 14L);
        order.verify(collections).voidActive(id, 14L, actor, STORED, "Typed the wrong amount.");
        verify(refunds, never()).insertOutbox(any(), any(), any(), any(), any());

        clearInvocations(refunds, collections);
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "1040.00")));
        service.voidCollection(id, 13, "Typed the wrong amount.", actor);
        verify(collections).voidActive(id, 14L, actor, STORED, "Typed the wrong amount.");
        verify(refunds, never()).withdrawPending(any(), any(), any(), anyLong());
    }

    // Ticket 35 U-B3 (A4, D7, OD13): every refusal writes nothing, in the A4 order
    @Test
    void aRefundReviewRefusesTheOwnOrderAStaleVersionNoPendingRequestAndTheBounds() {
        when(orders.lockForRefundReview(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.reviewRefund(id, reject(4), actor)).isInstanceOf(OrderNotFoundException.class);

        // The own Order is refused before the version is compared, even at a stale version.
        lockForRefundReview(4, actor);
        assertThatThrownBy(() -> service.reviewRefund(id, reject(3), actor))
                .isInstanceOf(OwnOrderRefundReviewException.class);
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, "1.00"), actor))
                .isInstanceOf(OwnOrderRefundReviewException.class);
        verify(refunds, never()).open(any());

        lockForRefundReview(4, UUID.randomUUID());
        for (long stale : new long[] {3, 5}) {
            assertThatThrownBy(() -> service.reviewRefund(id, reject(stale), actor))
                    .isInstanceOf(StaleUpdateException.class);
        }
        when(refunds.open(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.reviewRefund(id, reject(4), actor)).isInstanceOf(StaleUpdateException.class);
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(UUID.randomUUID(),
                RefundRules.CUSTOMER, RefundRules.APPROVED, new BigDecimal("316.00"), new BigDecimal("200.00"))));
        assertThatThrownBy(() -> service.reviewRefund(id, reject(4), actor)).isInstanceOf(StaleUpdateException.class);

        // Cap C - R = 316.00; a customer request with no excess request opened has the excess 248.75 as its floor.
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "316.00")));
        when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
        for (String amount : new String[] {"0.01", "248.74", "316.01"}) {
            assertThatThrownBy(() -> service.reviewRefund(id, approve(4, amount), actor)).as(amount)
                    .isInstanceOf(InvalidRequestException.class);
        }
        when(refunds.excessOpenedForActive(id)).thenReturn(true);
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, "316.01"), actor))
                .isInstanceOf(InvalidRequestException.class);
        // No active collection leaves a cap of 0: only a rejection.
        when(collections.active(id)).thenReturn(null);
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, "0.01"), actor))
                .isInstanceOf(InvalidRequestException.class);
        verifyNothingWritten();
    }

    // Ticket 35 U-B3 (5.1, D4, D19, OD23): an approval writes one decision, one bump and one intent at one instant
    @Test
    void anApprovalWritesTheDecisionTheBumpAndOneIntentAtOneInstant() {
        UUID requestId = UUID.randomUUID();
        lockForRefundReview(4, null);
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(requestId,
                RefundRules.CUSTOMER, RefundRules.PENDING, new BigDecimal("316.00"), null)));
        when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
        stubDetail(5, "DELIVERED");

        service.reviewRefund(id, approve(4, "248.75"), actor);
        InOrder order = inOrder(orders, collections, refunds);
        order.verify(orders).lockForRefundReview(id);
        order.verify(refunds).open(id);
        order.verify(collections).active(id);
        order.verify(refunds).excessOpenedForActive(id);
        order.verify(refunds).approve(requestId, new BigDecimal("248.75"), "Reason", actor, STORED, 5L);
        order.verify(orders).bumpVersion(id);
        order.verify(refunds).insertOutbox(any(UUID.class), eq(id), eq(requestId), eq("REFUND_APPROVED"), eq(STORED));
        order.verify(orders).header(id);
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());

        // Once an excess request was opened for the active collection, the floor of a customer request is 0.01.
        clearInvocations(refunds, orders);
        when(refunds.excessOpenedForActive(id)).thenReturn(true);
        service.reviewRefund(id, approve(4, "0.01"), actor);
        verify(refunds).approve(requestId, new BigDecimal("0.01"), "Reason", actor, STORED, 5L);
        verify(orders).bumpVersion(id);

        // An excess request needs no excess check for its floor (0.01) and an approval opens nothing more (OD21).
        clearInvocations(refunds);
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(requestId,
                RefundRules.EXCESS, RefundRules.PENDING, new BigDecimal("248.75"), null)));
        service.reviewRefund(id, approve(4, "0.01"), actor);
        verify(refunds).approve(requestId, new BigDecimal("0.01"), "Reason", actor, STORED, 5L);
        verify(refunds, never()).excessOpenedForActive(any());
    }

    // Ticket 35 U-B3 (D14, OD21): a rejection writes its intent, then may open the deferred excess request
    @Test
    void aRejectionWritesItsIntentThenOpensTheDeferredExcessRequestOnlyWhenNoneWasOpened() {
        MDC.put("requestId", "req-35");
        UUID requestId = UUID.randomUUID();
        lockForRefundReview(4, null);
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(requestId,
                RefundRules.CUSTOMER, RefundRules.PENDING, new BigDecimal("1040.00"), null)));
        when(collections.active(id)).thenReturn(new BigDecimal("100.00"));
        stubDetail(5, "DELIVERED");

        service.reviewRefund(id, reject(4), actor);
        InOrder order = inOrder(orders, refunds);
        order.verify(refunds).reject(requestId, "Reason", actor, STORED, 5L);
        order.verify(orders).bumpVersion(id);
        order.verify(refunds).insertOutbox(any(UUID.class), eq(id), eq(requestId), eq("REFUND_REJECTED"), eq(STORED));
        order.verify(refunds).excessOpenedForActive(id);
        order.verify(refunds).insertExcess(any(UUID.class), eq(id), eq(new BigDecimal("32.75")), eq(STORED), eq(5L),
                eq("req-35"));
        order.verify(orders).header(id);
        verify(refunds, times(1)).insertOutbox(any(), any(), any(), any(), any());

        clearInvocations(refunds);
        when(refunds.excessOpenedForActive(id)).thenReturn(true);
        service.reviewRefund(id, reject(4), actor);
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());

        // No excess: the check is not even asked.
        clearInvocations(refunds);
        when(collections.active(id)).thenReturn(PAYABLE);
        service.reviewRefund(id, reject(4), actor);
        verify(refunds).reject(requestId, "Reason", actor, STORED, 5L);
        verify(refunds, never()).excessOpenedForActive(any());
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());

        // No active collection: no excess, so the check is not asked either.
        clearInvocations(refunds);
        when(collections.active(id)).thenReturn(null);
        service.reviewRefund(id, reject(4), actor);
        verify(refunds).reject(requestId, "Reason", actor, STORED, 5L);
        verify(refunds, never()).excessOpenedForActive(any());
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());
    }

    // Ticket 35 A7 (OD13): the detail's ownOrder is true only for the viewer who is the Order's customer
    @Test
    void theDetailMarksOwnOrderPerViewer() {
        stubDetail(5, "DELIVERED", actor);
        assertThat(service.detail(id, actor).payment().ownOrder()).isTrue();
        assertThat(service.detail(id, UUID.randomUUID()).payment().ownOrder()).isFalse();
        stubDetail(5, "DELIVERED", null);
        assertThat(service.detail(id, actor).payment().ownOrder()).as("a guest Order").isFalse();
    }

    // Ticket 35 D18: the review lock's text form holds neither the amount nor the customer's id
    @Test
    void theRefundReviewLockTextFormHoldsNoAmountOrCustomer() {
        UUID customer = UUID.randomUUID();
        var lock = new StaffOrderRepository.RefundReviewLock(
                new StaffOrderRepository.CollectionLock("DELIVERED", 12, PICKUP), customer);
        assertThat(lock.toString()).isEqualTo("RefundReviewLock[CollectionLock[status=DELIVERED, version=12, dispatchedAt=" + PICKUP + "]]")
                .doesNotContain("67.25", customer.toString());
        assertThat(pending(RefundRules.CUSTOMER, "1040.00").toString())
                .isEqualTo("OpenRequest[source=CUSTOMER, state=PENDING_REVIEW]");
        assertThat(approve(4, "1040.00").toString()).doesNotContain("1040", "Reason");
    }

    // ---- Ticket 36 U-B3: the record command (A6, D5, D6, D7, D15)

    /** The collection time of the Order's active collection; 10:30 on 8 Dec in Dhaka, before {@code NOW}. */
    private static final Instant COLLECTED = Instant.parse("2026-12-08T04:30:00Z");
    private static final java.time.LocalDate TODAY = java.time.LocalDate.of(2026, 12, 8);

    /** An APPROVED request of {@code approved} on an Order at version 4 whose active collection is {@code collected}. */
    private UUID stubRecord(String approved, String collected, String recorded) {
        lockForRefundReview(4, null);
        UUID requestId = UUID.randomUUID();
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(requestId,
                RefundRules.CUSTOMER, RefundRules.APPROVED, new BigDecimal("1040.00"), new BigDecimal(approved))));
        when(collections.activeCollection(id)).thenReturn(new CodCollectionRepository.ActiveCollection(
                new BigDecimal(collected), COLLECTED));
        when(refunds.completedSum(id)).thenReturn(new BigDecimal(recorded));
        stubDetail(5, "DELIVERED");
        return requestId;
    }

    private static StaffOrderRequests.RefundRecordBody recordBody(long version, String amount, java.time.LocalDate on,
                                                                  String note) {
        return new StaffOrderRequests.RefundRecordBody(version, new BigDecimal(amount), on, "Cash receipt 0142", note);
    }

    private void verifyNoRecordWritten() {
        verify(refunds, never()).insertRefund(any(), any(), any(), any(), any(), any(), any(), any(), any(),
                anyLong(), any());
        verify(refunds, never()).complete(any());
        verify(orders, never()).bumpVersion(any());
        verify(refunds, never()).insertOutbox(any(), any(), any(), any(), any());
    }

    @Test
    void recordingTheFullApprovalWritesTheRefundTheCompletionTheBumpAndTheIntentAtOneInstant() {
        MDC.put("requestId", "req-36");
        UUID requestId = stubRecord("200.00", "316.00", "0.00");

        assertThat(service.recordRefund(id, recordBody(4, "200.00", TODAY, null), actor).version()).isEqualTo(5);

        InOrder order = inOrder(orders, collections, refunds);
        order.verify(orders).lockForRefundReview(id);
        order.verify(refunds).open(id);
        order.verify(collections).activeCollection(id);
        order.verify(refunds).completedSum(id);
        order.verify(refunds).insertRefund(any(UUID.class), eq(id), eq(requestId), eq(new BigDecimal("200.00")),
                eq(TODAY), eq("Cash receipt 0142"), isNull(), eq(actor), eq(STORED), eq(5L), eq("req-36"));
        order.verify(refunds).complete(requestId);
        order.verify(orders).bumpVersion(id);
        order.verify(refunds).insertOutbox(any(UUID.class), eq(id), eq(requestId), eq("REFUND_COMPLETED"),
                eq(STORED));
        order.verify(orders).header(id);
        verify(refunds, never()).approve(any(), any(), any(), any(), any(), anyLong());
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());
        verify(refunds, times(1)).insertOutbox(any(), any(), any(), any(), any());
    }

    @Test
    void aShortAmountWithANoteIsRecordedAndTheDateMayBeAnyDayFromTheCollectionToToday() {
        UUID requestId = stubRecord("50.00", "67.25", "0.00");
        for (var on : List.of(TODAY, java.time.LocalDate.of(2026, 12, 8))) {
            service.recordRefund(id, recordBody(4, "0.01", on, "Customer took the rest as goods"), actor);
        }
        verify(refunds, times(2)).insertRefund(any(UUID.class), eq(id), eq(requestId), eq(new BigDecimal("0.01")),
                eq(TODAY), eq("Cash receipt 0142"), eq("Customer took the rest as goods"), eq(actor), eq(STORED),
                eq(5L), any());
        verify(refunds, times(2)).complete(requestId);
    }

    @Test
    void theFloorIsTheUnreturnedExcessCappedAtTheApprovalAndAPartialAmountNeedsANote() {
        // collection 316 against a payable total 67.25: excess 248.75; approval 316 -> floor 248.75
        stubRecord("316.00", "316.00", "0.00");
        for (String below : new String[] {"248.74", "0.01"}) {
            assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, below, TODAY, "Why"), actor)).as(below)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "300.00", TODAY, null), actor))
                .as("below the approval without a note").isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "316.01", TODAY, "Why"), actor))
                .as("above the approval").isInstanceOf(InvalidRequestException.class);
        verifyNoRecordWritten();
        service.recordRefund(id, recordBody(4, "248.75", TODAY, "Why"), actor);
        service.recordRefund(id, recordBody(4, "316.00", TODAY, null), actor);
        verify(refunds, times(2)).complete(any());

        // an approval below the excess must be recorded in full
        clearInvocations(refunds, orders);
        stubRecord("100.00", "316.00", "0.00");
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "99.99", TODAY, "Why"), actor))
                .isInstanceOf(InvalidRequestException.class);
        service.recordRefund(id, recordBody(4, "100.00", TODAY, null), actor);

        // R counts: 100.00 recorded leaves 148.75 unreturned
        clearInvocations(refunds, orders);
        stubRecord("200.00", "316.00", "100.00");
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "148.74", TODAY, "Why"), actor))
                .isInstanceOf(InvalidRequestException.class);
        service.recordRefund(id, recordBody(4, "148.75", TODAY, "Why"), actor);

        // R beyond the excess leaves only the 0.01 floor
        clearInvocations(refunds, orders);
        stubRecord("200.00", "316.00", "250.00");
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "0.00", TODAY, "Why"), actor))
                .isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void theMoneyDateIsBetweenTheCollectionDayAndTodayOnTheDhakaCalendar() {
        stubRecord("50.00", "67.25", "0.00");
        // the collection was 8 Dec 10:30 and now is 8 Dec 11:10 in Dhaka: only that day is allowed
        for (var bad : List.of(java.time.LocalDate.of(2026, 12, 7), java.time.LocalDate.of(2026, 12, 9))) {
            assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "50.00", bad, null), actor)).as("%s", bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        verifyNoRecordWritten();
        service.recordRefund(id, recordBody(4, "50.00", TODAY, null), actor);
        verify(refunds).complete(any());
    }

    @Test
    void aRecordRefusesTheOwnOrderEvenAtAStaleVersionThenAStaleVersionAndNoApprovedRequest() {
        when(orders.lockForRefundReview(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "1.00", TODAY, null), actor))
                .isInstanceOf(OrderNotFoundException.class);

        lockForRefundReview(4, actor);
        for (long version : new long[] {3, 4}) {
            assertThatThrownBy(() -> service.recordRefund(id, recordBody(version, "1.00", TODAY, null), actor))
                    .isInstanceOf(OwnOrderRefundReviewException.class);
        }
        verify(refunds, never()).open(any());

        lockForRefundReview(4, UUID.randomUUID());
        for (long stale : new long[] {3, 5, 0}) {
            assertThatThrownBy(() -> service.recordRefund(id, recordBody(stale, "1.00", TODAY, null), actor))
                    .isInstanceOf(StaleUpdateException.class);
        }
        verify(refunds, never()).open(any());
        when(refunds.open(id)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "1.00", TODAY, null), actor))
                .isInstanceOf(StaleUpdateException.class);
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "316.00")));
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "1.00", TODAY, null), actor))
                .as("a pending request is not recordable").isInstanceOf(StaleUpdateException.class);
        verify(collections, never()).activeCollection(any());
        verifyNoRecordWritten();
    }

    @Test
    void anApprovedRequestWithoutAnActiveCollectionIsAnInternalFaultBeforeTheDateIsChecked() {
        stubRecord("200.00", "67.25", "0.00");
        when(collections.activeCollection(id)).thenReturn(null);
        // an invalid amount and date too: the invariant fault wins, with nothing written
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "999.00", java.time.LocalDate.of(2020, 1, 1),
                null), actor)).isInstanceOf(IllegalStateException.class);
        verify(refunds, never()).completedSum(any());
        verifyNoRecordWritten();
    }

    @Test
    void theRecordedTotalNeverExceedsTheCollectionEvenWhenTheOtherRulesPass() {
        // R 300 of C 316 with a 200 approval: the rules allow 200, the sum backstop (D6) refuses it as a fault
        stubRecord("200.00", "316.00", "300.00");
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "200.00", TODAY, null), actor))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("200").hasMessageNotContaining("300");
        verifyNoRecordWritten();
        // exactly C is allowed
        clearInvocations(refunds, orders);
        stubRecord("216.00", "316.00", "100.00");
        service.recordRefund(id, recordBody(4, "216.00", TODAY, null), actor);
        verify(refunds).complete(any());
    }

    // Ticket 36 D12/D13: the review and void read the real R
    @Test
    void anApprovalFloorAndCapUseTheRecordedTotalAndAVoidIsRefusedOnceAnythingIsRecorded() {
        lockForRefundReview(4, null);
        var requestId = UUID.randomUUID();
        when(refunds.open(id)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(requestId,
                RefundRules.CUSTOMER, RefundRules.PENDING, new BigDecimal("1040.00"), null)));
        when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
        when(refunds.completedSum(id)).thenReturn(new BigDecimal("100.00"));
        stubDetail(5, "DELIVERED");
        // C - R = 216 caps the approval, the unreturned excess 148.75 is its floor
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, "216.01"), actor))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, "148.74"), actor))
                .isInstanceOf(InvalidRequestException.class);
        service.reviewRefund(id, approve(4, "148.75"), actor);
        verify(refunds).approve(requestId, new BigDecimal("148.75"), "Reason", actor, STORED, 5L);
        service.reviewRefund(id, approve(4, "216.00"), actor);
        verify(refunds).approve(requestId, new BigDecimal("216.00"), "Reason", actor, STORED, 5L);

        // a void with R > 0 is refused (D13), nothing written
        lockForCollection("DELIVERED", 4, new BigDecimal("316.00"));
        assertThatThrownBy(() -> service.voidCollection(id, 4, "Reason", actor))
                .isInstanceOf(InvalidRequestException.class);
        verify(collections, never()).voidActive(any(), anyLong(), any(), any(), any());
    }

    private void lockForRefundReview(long version, UUID customer) {
        when(orders.lockForRefundReview(id)).thenReturn(Optional.of(new StaffOrderRepository.RefundReviewLock(
                new StaffOrderRepository.CollectionLock("DELIVERED", version, PICKUP), customer)));
        // Ticket 39: the payable follows the latest revision and is read after the lock, in its own statement.
        when(orders.payable(id)).thenReturn(PAYABLE);
    }

    private static RefundRequestRepository.OpenRequest pending(String source, String requested) {
        return new RefundRequestRepository.OpenRequest(UUID.randomUUID(), source, RefundRules.PENDING,
                new BigDecimal(requested), null);
    }

    private static StaffOrderRequests.Review approve(long version, String amount) {
        return new StaffOrderRequests.Review(version, StaffOrderRequests.Outcome.APPROVE, new BigDecimal(amount),
                "Reason");
    }

    private static StaffOrderRequests.Review reject(long version) {
        return new StaffOrderRequests.Review(version, StaffOrderRequests.Outcome.REJECT, null, "Reason");
    }

    private void lockForCollection(String status, long version, BigDecimal active) {
        when(orders.lockForCollection(id))
                .thenReturn(Optional.of(new StaffOrderRepository.CollectionLock(status, version, PICKUP)));
        when(orders.payable(id)).thenReturn(PAYABLE);
        when(collections.active(id)).thenReturn(active);
    }

    private void assertRecordRefused(long version, BigDecimal amount, Instant at,
                                     Class<? extends RuntimeException> refusal) {
        assertThatThrownBy(() -> service.recordCollection(id, version, amount, at, null, actor)).isInstanceOf(refusal);
    }

    private void verifyNothingWritten() {
        verify(orders, never()).bumpVersion(any());
        verify(collections, never()).insert(any(), any(), any(), any(), any(), anyLong(), any(), any(), any());
        verify(collections, never()).voidActive(any(), anyLong(), any(), any(), any());
        verifyNoRefundWritten();
        verify(orders, never()).header(any());
    }

    /** Ticket 35: no refund request row, decision, withdrawal or refund intent. */
    private void verifyNoRefundWritten() {
        verify(refunds, never()).insertCustomer(any(), any(), any(), any(), any(), anyLong(), any());
        verify(refunds, never()).insertExcess(any(), any(), any(), any(), anyLong(), any());
        verify(refunds, never()).approve(any(), any(), any(), any(), any(), anyLong());
        verify(refunds, never()).reject(any(), any(), any(), any(), anyLong());
        verify(refunds, never()).withdrawPending(any(), any(), any(), anyLong());
        verify(refunds, never()).insertOutbox(any(), any(), any(), any(), any());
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
            order.verify(orders).revisions(id);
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

    // Ticket 39 U-B5 (D3, D4): lock, then the clock, then the inputs, then the writes at one time
    @Test
    void aRevisionLocksThenReadsTheClockThenTheInputsThenWritesOneRevisionAtOneTime() {
        MDC.put("requestId", "req-39");
        var clock = mock(Clock.class);
        when(clock.instant()).thenReturn(NOW);
        var timed = new StaffOrderService(orders, collections, refunds, users, clock);
        lockForReview("CONFIRMED", 6, 1, ReviewState.NOT_REQUIRED);
        inputs(1, line(1, 3, true), line(2, 1, false));
        stubDetail(7, "CONFIRMED");

        timed.revise(id, new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(1, 2)), "Agreed by phone"),
                actor);

        InOrder order = inOrder(orders, clock);
        order.verify(orders).lockForReview(id);
        order.verify(clock).instant();
        order.verify(orders).revisionInputs(id);
        var revised = org.mockito.ArgumentCaptor.forClass(RevisionRules.Revised.class);
        order.verify(orders).insertRevision(any(UUID.class), eq(id), eq(2), eq(7L), revised.capture(),
                eq("Agreed by phone"), eq(actor), eq(STORED), eq("req-39"));
        order.verify(orders).insertRevisionLines(eq(id), eq(2), any());
        order.verify(orders).markRevised(id, true);
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_REVISED"), eq(STORED));
        order.verify(orders).header(id);
        assertThat(revised.getValue().total()).isEqualByComparingTo("98.25");
        verify(orders, never()).markCancelled(any());
        verify(orders, never()).insertStatusChange(any(), any(), any(), any(), anyLong(), any(), any(), any(), any());
        verify(orders, never()).bumpVersion(any());
    }

    // Ticket 39 U-B5 (D9): the flag passed on is the materiality of the change
    @Test
    void aRevisionOfOnlyUnflaggedLinesIsNotMaterial() {
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        inputs(1, line(1, 3, true), line(2, 2, false));
        stubDetail(7, "PLACED");
        service.revise(id, new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(2, 0)), "Agreed"), actor);
        verify(orders).markRevised(id, false);
        verify(orders, times(1)).insertRevision(any(), any(), anyInt(), anyLong(), any(), any(), any(), any(), any());
        verify(orders, times(1)).insertOutbox(any(), any(), eq("ORDER_REVISED"), any());
    }

    // Ticket 39 U-B5 (D3, D4): the state check comes before the content checks
    @Test
    void aRevisionOutsideTheStateOrVersionIsStaleEvenWithABadChange() {
        var bad = new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(99, 0)), "Agreed");
        for (var status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED")) {
            lockForReview(status, 6, 1, ReviewState.NOT_REQUIRED);
            assertThatThrownBy(() -> service.revise(id, bad, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        lockForReview("PLACED", 7, 1, ReviewState.NOT_REQUIRED);
        assertThatThrownBy(() -> service.revise(id, bad, actor)).isInstanceOf(StaleUpdateException.class);
        verify(orders, never()).revisionInputs(any());
        verifyNothingRevised();
    }

    // Ticket 39 U-B5 (D12): the twenty-first revision is stale, before the content checks
    @Test
    void aRevisionAtTheCapIsStaleWithNothingWritten() {
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        inputs(21, line(1, 3, false));
        assertThatThrownBy(() -> service.revise(id, new StaffOrderRequests.Revise(6,
                List.of(new RevisionRules.Change(9, 0)), "Agreed"), actor)).isInstanceOf(StaleUpdateException.class);
        verifyNothingRevised();
        inputs(20, line(1, 3, false));
        stubDetail(7, "PLACED");
        service.revise(id, new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(1, 1)), "Agreed"), actor);
        verify(orders).insertRevision(any(), eq(id), eq(21), eq(7L), any(), any(), any(), any(), any());
    }

    // Ticket 39 U-B5: a missing Order is 404 and a bad change is 400, each with nothing written
    @Test
    void aMissingOrderIsNotFoundAndABadChangeIsRefusedWithNothingWritten() {
        when(orders.lockForReview(id)).thenReturn(Optional.empty());
        var change = new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(1, 0)), "Agreed");
        assertThatThrownBy(() -> service.revise(id, change, actor)).isInstanceOf(OrderNotFoundException.class);
        verify(orders, never()).revisionInputs(any());

        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        inputs(1, line(1, 3, false), line(2, 1, false));
        for (var bad : List.of(List.of(new RevisionRules.Change(9, 0)), List.of(new RevisionRules.Change(1, 3)),
                List.of(new RevisionRules.Change(1, 0), new RevisionRules.Change(2, 0)))) {
            assertThatThrownBy(() -> service.revise(id, new StaffOrderRequests.Revise(6, bad, "Agreed"), actor))
                    .as(bad.toString()).isInstanceOf(InvalidRequestException.class);
        }
        verifyNothingRevised();
    }

    // Ticket 39 U-B5 (T37-D7, C4): the payable is read after the lock and is what the note rule receives
    @Test
    void aCollectionReadsThePayableAfterTheLockAndChecksTheNoteAgainstIt() {
        lockForCollection("DELIVERED", 12, null);
        when(orders.payable(id)).thenReturn(new BigDecimal("50.00"));
        stubDetail(13, "DELIVERED");
        // 50.00 payable: a short amount needs a note, an exact amount does not.
        assertThatThrownBy(() -> service.recordCollection(id, 12, new BigDecimal("49.00"), PICKUP.plusSeconds(60),
                null, actor)).isInstanceOf(InvalidRequestException.class);
        service.recordCollection(id, 12, new BigDecimal("50.00"), PICKUP.plusSeconds(60), null, actor);
        InOrder order = inOrder(orders, collections);
        order.verify(orders).lockForCollection(id);
        order.verify(collections).active(id);
        order.verify(orders).payable(id);
        verify(orders, times(1)).bumpVersion(id);
    }

    // Ticket 39 U-B5: a stale collection never reads the payable
    @Test
    void aStaleCollectionDoesNotReadThePayable() {
        lockForCollection("DELIVERED", 12, null);
        assertThatThrownBy(() -> service.recordCollection(id, 11, PAYABLE, PICKUP.plusSeconds(60), null, actor))
                .isInstanceOf(StaleUpdateException.class);
        verify(orders, never()).payable(any());
        verify(orders, never()).bumpVersion(any());
    }

    private void inputs(int revisionNumber, RevisionRules.CurrentLine... lines) {
        when(orders.revisionInputs(id)).thenReturn(new StaffOrderRepository.RevisionInputs(List.of(lines),
                new BigDecimal("17.25"), revisionNumber));
    }

    private static RevisionRules.CurrentLine line(int line, int quantity, boolean flagged) {
        return new RevisionRules.CurrentLine(line, quantity, new BigDecimal("27.00"), new BigDecimal("3.00"), flagged);
    }

    private void verifyNothingRevised() {
        verify(orders, never()).insertRevision(any(), any(), anyInt(), anyLong(), any(), any(), any(), any(), any());
        verify(orders, never()).insertRevisionLines(any(), anyInt(), any());
        verify(orders, never()).markRevised(any(), anyBoolean());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());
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
        stubDetail(version, status, null);
    }

    private void stubDetail(long version, String status, UUID customer) {
        stubDetail(version, status, customer, null);
    }

    private void stubDetail(long version, String status, UUID customer, StaffOrderViews.CancellationRequest request) {
        var header = new StaffOrderViews.Header(id, "MW-7K3Q-92XD", version, true, status, "COD", STORED,
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Recipient", "01711111111", "House 4", "Dhaka"), 1, 1, 1, null,
                customer, request);
        when(orders.header(id)).thenReturn(Optional.of(header));
        when(orders.lines(id)).thenReturn(List.of(StaffOrderViews.OrderLine.of(1, "Napa", null, "Strip", 2,
                2, new BigDecimal("25.00"), new BigDecimal("50.00"), new BigDecimal("50.00"), false)));
        when(orders.history(id)).thenReturn(List.of());
        when(orders.reviews(id)).thenReturn(List.of());
        when(orders.assignments(id)).thenReturn(List.of());
    }
}
