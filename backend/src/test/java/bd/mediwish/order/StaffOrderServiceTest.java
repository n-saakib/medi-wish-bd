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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InOrder;
import org.mockito.invocation.Invocation;
import org.slf4j.MDC;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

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
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * {@code StaffOrderService} over mocked repositories: the queue and detail reads and every staff command (Tickets 34,
 * 35, 36, 37, 38, 39, 40, 41, 42, 43, 52; U-B2 to U-B5). A command locks the Order first; an absent Order, a stale
 * version or a wrong state is refused with nothing written; otherwise it writes exactly its rows at one time.
 */
class StaffOrderServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-08T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-08T05:10:02.000001Z");
    /** Ticket 42: the pickup time of a Delivered Order and its payable total (the stubbed summary total). */
    private static final Instant PICKUP = Instant.parse("2026-12-08T04:05:42.5Z");
    private static final BigDecimal PAYABLE = new BigDecimal("67.25");
    /** The collection time of the Order's active collection; 10:30 on 8 Dec in Dhaka, before {@code NOW}. */
    private static final Instant COLLECTED = Instant.parse("2026-12-08T04:30:00Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 8);
    /** Every repository method a refused command may have called. */
    private static final Set<String> READS = Set.of("lockForConfirm", "lockForReview", "lockForCollection",
            "lockForRefundReview", "reviewState", "cancellationRequested", "cancellationNoteState", "revisionInputs",
            "payable", "active", "activeCollection", "open", "completedSum", "excessOpenedForActive");
    /** The statements of the detail re-read that follows an accepted command. */
    private static final Set<String> DETAIL_READS = Set.of("header", "lines", "history", "reviews", "assignments",
            "revisions", "cancellationNotes", "list");

    private final UUID id = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    /** The delivery person a dispatch command names. */
    private final UUID person = UUID.randomUUID();
    private final StaffOrderRepository orders = mock(StaffOrderRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final CodCollectionRepository collections = mock(CodCollectionRepository.class);
    private final RefundRequestRepository refunds = mock(RefundRequestRepository.class);
    private final StaffOrderService service = new StaffOrderService(orders, collections, refunds, users,
            Clock.fixed(NOW, ZoneOffset.UTC));

    /** The service's commands and the lock each takes first. */
    private enum Command {
        confirm("lockForConfirm"), approve("lockForReview"), reject("lockForReview"), ready("lockForReview"),
        reassign("lockForReview"), retry("lockForReview"), returned("lockForReview"), recordFailed("lockForReview"),
        cancel("lockForReview"), revise("lockForReview"), recordCancellationRequest("lockForReview"),
        addCoordinationNote("lockForReview"), recordCollection("lockForCollection"),
        voidCollection("lockForCollection"), reviewRefund("lockForRefundReview"), recordRefund("lockForRefundReview");

        private final String lock;

        Command(String lock) { this.lock = lock; }
    }

    /** Ticket 36: no Refund recorded unless a test says so (R = 0). */
    @BeforeEach
    void noRefundsRecorded() {
        when(refunds.completedSum(any())).thenReturn(new BigDecimal("0.00"));
    }

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    // ---- reads

    // U-B2, U-B3; Tickets 35, 42 and 52: one row per filter
    @Test
    void aQueuePageReadsTheCountThenThePageForEachFilter() {
        var item = StaffOrderViews.QueueItem.of(id, "MW-7K3Q-92XD", STORED, true, "PLACED", false,
                ReviewState.NOT_REQUIRED, "COD", new BigDecimal("67.25"));
        when(orders.count("PLACED", false, false, false, null)).thenReturn(23L);
        when(orders.page("PLACED", false, false, false, null, 20L, 20)).thenReturn(List.of(item));
        assertThat(service.queue("PLACED", false, false, false, null, 1))
                .isEqualTo(new StaffOrderViews.QueuePage(List.of(item), 1, 20, 23));
        verify(orders).count("PLACED", false, false, false, null);
        verify(orders).page("PLACED", false, false, false, null, 20L, 20);
        verifyNoMoreInteractions(orders);

        clearInvocations(orders);
        when(orders.count(null, true, false, false, null)).thenReturn(1L);
        assertThat(service.queue(null, true, false, false, null, 0).totalItems()).as("review").isEqualTo(1);
        verify(orders).count(null, true, false, false, null);
        verify(orders).page(null, true, false, false, null, 0L, 20);
        verifyNoMoreInteractions(orders);

        clearInvocations(orders);
        when(orders.count(null, false, true, false, null)).thenReturn(1L);
        assertThat(service.queue(null, false, true, false, null, 0).totalItems()).as("collection").isEqualTo(1);
        verify(orders).count(null, false, true, false, null);
        verify(orders).page(null, false, true, false, null, 0L, 20);
        verifyNoMoreInteractions(orders);

        clearInvocations(orders);
        when(orders.count(null, false, false, true, null)).thenReturn(21L);
        assertThat(service.queue(null, false, false, true, null, 1).totalItems()).as("messages").isEqualTo(21);
        verify(orders).count(null, false, false, true, null);
        verify(orders).page(null, false, false, true, null, 20L, 20);
        verifyNoMoreInteractions(orders);

        clearInvocations(orders);
        when(orders.count(null, false, false, false, "PENDING")).thenReturn(21L);
        assertThat(service.queue(null, false, false, false, "PENDING", 1).totalItems()).as("refund").isEqualTo(21);
        verify(orders).count(null, false, false, false, "PENDING");
        verify(orders).page(null, false, false, false, "PENDING", 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aPagePastTheEndSkipsThePageQueryAndTheLastPageDoesNotOverflow() {
        when(orders.count(null, false, false, false, null)).thenReturn(20L);
        assertThat(service.queue(null, false, false, false, null, 1))
                .isEqualTo(new StaffOrderViews.QueuePage(List.of(), 1, 20, 20));
        verify(orders, never()).page(any(), anyBoolean(), anyBoolean(), anyBoolean(), any(), anyLong(), anyInt());

        when(orders.count("CONFIRMED", false, false, false, null)).thenReturn(20_000_000_000L);
        when(orders.page("CONFIRMED", false, false, false, null, 19_999_999_980L, 20)).thenReturn(List.of());
        assertThat(service.queue("CONFIRMED", false, false, false, null, 999_999_999).page()).isEqualTo(999_999_999);
        verify(orders).page("CONFIRMED", false, false, false, null, 19_999_999_980L, 20);
    }

    // U-B2; Ticket 35 A7 (OD13): ownOrder is true only for the viewer who is the Order's customer
    @Test
    void theDetailShowsTheOrderAsTheViewerSeesItOrIsNotFound() {
        stubDetail(5, "PLACED", actor);
        var detail = service.detail(id, actor);
        assertThat(detail.id()).isEqualTo(id);
        assertThat(detail.lines()).hasSize(1);
        assertThat(detail.history()).extracting(StaffOrderViews.HistoryEntry::status).containsExactly("PLACED");
        assertThat(detail.payment().ownOrder()).isTrue();
        assertThat(service.detail(id, UUID.randomUUID()).payment().ownOrder()).isFalse();
        stubDetail(5, "PLACED", null);
        assertThat(service.detail(id, actor).payment().ownOrder()).as("a guest Order").isFalse();

        UUID absent = UUID.randomUUID();
        when(orders.header(absent)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.detail(absent, actor)).isInstanceOf(OrderNotFoundException.class);
        verify(orders, never()).lines(absent);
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

    // ---- refusals shared by the commands

    // U-B2, U-B3
    @ParameterizedTest
    @EnumSource(Command.class)
    void everyCommandOnAnAbsentOrderIsNotFoundAndReadsNothingMore(Command command) {
        // An unstubbed lock finds no Order.
        assertThatThrownBy(() -> call(command, 0)).isInstanceOf(OrderNotFoundException.class);
        assertThat(mockingDetails(orders).getInvocations()).extracting(call -> call.getMethod().getName())
                .containsExactly(command.lock);
        verifyNoInteractions(users, collections, refunds);
    }

    // U-B2 to U-B5; Ticket 40 implementation review: no users row is read before the version is checked
    @ParameterizedTest
    @EnumSource(Command.class)
    void everyCommandAtAStaleVersionWritesNothing(Command command) {
        for (long stale : new long[] {5, 7}) {
            clearAll();
            stubAccepted(command, acceptedStatus(command), 6);
            assertRefusedAsStale(command, stale, command + " at " + stale);
            if (command == Command.reviewRefund || command == Command.recordRefund) {
                verify(refunds, never()).open(any());
            }
        }
    }

    // U-B2 to U-B5: every other status or record state the rule tables do not already own
    @ParameterizedTest
    @CsvSource({
            "confirm, CONFIRMED",
            "approve, CANCELLED OUT_FOR_DELIVERY",
            "reject, CANCELLED OUT_FOR_DELIVERY",
            "ready, PLACED",
            "reassign, CONFIRMED",
            "retry, OUT_FOR_DELIVERY",
            "returned, DELIVERED",
            "recordFailed, FAILED_DELIVERY",
            "cancel, OUT_FOR_DELIVERY",
            "revise, OUT_FOR_DELIVERY",
            "recordCancellationRequest, READY_FOR_DELIVERY",
            "addCoordinationNote, DELIVERED",
            "recordCollection, OUT_FOR_DELIVERY ACTIVE_COLLECTION",
            "voidCollection, NO_COLLECTION",
            "reviewRefund, NO_REQUEST APPROVED_REQUEST",
            "recordRefund, NO_REQUEST PENDING_REQUEST"})
    void everyCommandInTheWrongStateWritesNothing(Command command, String states) {
        for (String wrong : states.split(" ")) {
            clearAll();
            stubAccepted(command, acceptedStatus(command), 6);
            switch (wrong) {
                case "ACTIVE_COLLECTION" -> when(collections.active(id)).thenReturn(PAYABLE);
                case "NO_COLLECTION" -> when(collections.active(id)).thenReturn(null);
                case "NO_REQUEST" -> when(refunds.open(id)).thenReturn(Optional.empty());
                case "APPROVED_REQUEST" -> when(refunds.open(id)).thenReturn(Optional.of(approved("200.00")));
                case "PENDING_REQUEST" -> when(refunds.open(id))
                        .thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "316.00")));
                default -> stubAccepted(command, wrong, 6);
            }
            assertRefusedAsStale(command, 6, command + " " + wrong);
            if (command == Command.recordRefund) verify(collections, never()).activeCollection(any());
        }
    }

    // U-B3
    @Test
    void onlyAPendingReviewCanBeDecided() {
        // Never required, already approved (no withdrawal), already rejected.
        for (var state : List.of(ReviewState.NOT_REQUIRED, ReviewState.APPROVED, ReviewState.REJECTED)) {
            for (var status : List.of("PLACED", "CONFIRMED")) {
                for (var command : List.of(Command.approve, Command.reject)) {
                    clearAll();
                    lockForReview(status, 3, 2, state);
                    assertRefusedAsStale(command, 3, command + " " + status + " " + state);
                }
            }
        }
    }

    // Tickets 40 and 41 (OD3): the person rules; DispatchRulesTest owns the role and account state table
    @Test
    void onlyAnEligibleDifferentPersonIsAcceptedAndOnlyAnIneligibleAssigneeLetsStaffRecordAFailure() {
        for (var target : List.of(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)),
                Optional.of(user(UserRole.DELIVERY_PERSON, AccountState.CLOSURE_REQUESTED)),
                Optional.<User>empty())) {
            for (var command : List.of(Command.ready, Command.reassign, Command.retry)) {
                clearAll();
                stubAccepted(command, acceptedStatus(command), 6);
                when(users.findByIdForShare(person)).thenReturn(target);
                assertStaleAndOnlyReads(command, command + " " + target.map(User::role));
            }
        }

        clearAll();
        lockAssigned("READY_FOR_DELIVERY", 6, person);
        eligible(person);
        assertStaleAndOnlyReads(Command.reassign, "the same assignee");

        clearAll();
        lockAssigned("FAILED_DELIVERY", 6, person);
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)));
        assertStaleAndOnlyReads(Command.retry, "retry to the assignee who is no longer eligible");

        clearAll();
        lockAssigned("OUT_FOR_DELIVERY", 6, person);
        eligible(person);
        assertStaleAndOnlyReads(Command.recordFailed, "the assignee is still eligible");

        clearAll();
        lockAssigned("OUT_FOR_DELIVERY", 8, person);
        when(users.findByIdForShare(person)).thenReturn(Optional.of(user(UserRole.CUSTOMER, AccountState.ACTIVE)));
        stubDetail(9, "FAILED_DELIVERY");
        service.recordFailed(id, 8, "Assignee left; parcel recovered by store.", actor);
        InOrder order = inOrder(orders, users);
        order.verify(orders).lockForReview(id);
        order.verify(users).findByIdForShare(person);
        order.verify(orders).markFailed(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("OUT_FOR_DELIVERY"),
                eq("FAILED_DELIVERY"), eq(9L), eq(actor), eq(STORED), isNull(),
                eq("Assignee left; parcel recovered by store."));
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_DELIVERY_FAILED"), eq(STORED));
    }

    // ---- confirmation, review, dispatch and delivery outcomes

    // U-B2: a guest Order and an account without email get the same change and no outbox row
    @Test
    void aConfirmationWritesTheChangeAndANoticeOnlyForACustomerWithAnEmail() {
        when(orders.lockForConfirm(id)).thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("PLACED", 0, false)));
        stubDetail(1, "CONFIRMED");
        service.confirm(id, 0, actor);
        verify(orders).markConfirmed(id);
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("PLACED"), eq("CONFIRMED"), eq(1L), eq(actor),
                eq(STORED), isNull(), isNull());
        verify(orders, never()).insertOutbox(any(), any(), any(), any());

        clearInvocations(orders);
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
        verifyReread(order);
        verifyNoMoreInteractions(orders);
    }

    // U-B3; Ticket 40 (D6): also while Ready for delivery
    @Test
    void approvalBumpsTheVersionAndRecordsTheLockedRevisionThenRereads() {
        MDC.put("requestId", "req-37");
        for (var status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY")) {
            lockForReview(status, 4, 2, ReviewState.PENDING);
            stubDetail(5, status);

            assertThat(service.approve(id, 4, actor).version()).isEqualTo(5);

            InOrder order = inOrder(orders);
            order.verify(orders).lockForReview(id);
            order.verify(orders).reviewState(id, 2);
            order.verify(orders).bumpVersion(id);
            order.verify(orders).insertReview(any(UUID.class), eq(id), eq(ReviewState.APPROVED), eq(2), eq(5L),
                    isNull(), eq(actor), eq(STORED), eq("req-37"));
            verifyReread(order);
            verifyNoMoreInteractions(orders);
            clearInvocations(orders);
        }
    }

    // U-B3; Ticket 40 (D6)
    @Test
    void rejectionCancelsAndWritesReviewStatusChangeAndOneOutboxRowAtOneTime() {
        MDC.put("requestId", "req-37");
        // Guest and account Orders alike: the lock reads no recipient fact and the outbox row is unconditional.
        for (var status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY")) {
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
            verifyReread(order);
            verifyNoMoreInteractions(orders);
            clearInvocations(orders);
        }
    }

    // Ticket 40
    @Test
    void readyLocksTheOrderThenTheTargetAndWritesStatusAssignmentAndChangeAtOneTime() {
        MDC.put("requestId", "req-40");
        lockForReview("CONFIRMED", 4, 1, ReviewState.PENDING);
        eligible(person);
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
        lockAssigned("READY_FOR_DELIVERY", 6, UUID.randomUUID());
        eligible(person);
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
    void theDeliveryPeopleReadIsLimitedTo200() {
        var people = new StaffOrderViews.DeliveryPeople(List.of(), 0);
        when(orders.deliveryPeople(200)).thenReturn(people);
        assertThat(service.deliveryPeople()).isSameAs(people);
    }

    // Ticket 41 U-B3 (D7, OD4): an assignment row only when the person changes
    @Test
    void aRetryToAnotherPersonWritesStatusAssignmentChangeAndOneOutboxRowAtOneTime() {
        lockAssigned("FAILED_DELIVERY", 8, person);
        eligible(person);
        stubDetail(9, "OUT_FOR_DELIVERY");
        service.retry(id, 8, person, actor);
        verify(orders).markRetry(id, person);
        verify(orders, never()).insertAssignment(any(), any(), any(), anyLong(), any(), any(), any());
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("FAILED_DELIVERY"), eq("OUT_FOR_DELIVERY"),
                eq(9L), eq(actor), eq(STORED), isNull(), isNull());
        verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_OUT_FOR_DELIVERY"), eq(STORED));

        clearAll();
        MDC.put("requestId", "req-41");
        lockAssigned("FAILED_DELIVERY", 8, UUID.randomUUID());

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

    // Ticket 41 U-B3 (D8, D16); Ticket 43 U-B4 (D7): from Failed, or from Out with a Cancellation Request
    @Test
    void aReturnWritesTheChangeFromFailedOrFromOutWithARequest() {
        lockAssigned("FAILED_DELIVERY", 8, UUID.randomUUID());
        stubDetail(9, "RETURNED");

        assertThat(service.returned(id, 8, actor).status()).isEqualTo("RETURNED");

        InOrder order = inOrder(orders);
        order.verify(orders).lockForReview(id);
        order.verify(orders).markReturned(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("FAILED_DELIVERY"), eq("RETURNED"),
                eq(9L), eq(actor), eq(STORED), isNull(), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_RETURNED"), eq(STORED));
        // A Failed return costs no request read; no assignment, money or stock is written.
        verify(orders, never()).cancellationRequested(any());
        assertThat(written()).containsExactly("markReturned", "insertStatusChange", "insertOutbox");
        verifyNoInteractions(users);

        clearAll();
        MDC.put("requestId", "req-43");
        lockAssigned("OUT_FOR_DELIVERY", 8, UUID.randomUUID());
        when(orders.cancellationRequested(id)).thenReturn(true);

        assertThat(service.returned(id, 8, actor).status()).isEqualTo("RETURNED");

        order = inOrder(orders);
        order.verify(orders).lockForReview(id);
        order.verify(orders).cancellationRequested(id);
        order.verify(orders).markReturned(id);
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq("OUT_FOR_DELIVERY"), eq("RETURNED"),
                eq(9L), eq(actor), eq(STORED), eq("req-43"), isNull());
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq("ORDER_RETURNED"), eq(STORED));
        assertThat(written()).containsExactly("markReturned", "insertStatusChange", "insertOutbox");
        verifyNoInteractions(users);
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

        // Failed and every other status cost no extra statement, even when a request exists.
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED",
                "RETURNED", "CANCELLED")) {
            lockAssigned(status, 8, UUID.randomUUID());
            assertThatThrownBy(() -> service.returned(id, 9, actor)).as(status)
                    .isInstanceOf(StaleUpdateException.class);
        }
        verify(orders, times(2)).cancellationRequested(id);
        assertOnlyReads("returned");
    }

    // ---- Cancellation Request and coordination notes

    // Ticket 43 U-B4 (D3, D4, D19): lock, the state read, the clock, then one row and the version bump.
    @ParameterizedTest
    @ValueSource(strings = {"request", "note"})
    void aRequestAndANoteEachWriteOneRowAndTheVersionBumpAndNothingElse(String row) {
        MDC.put("requestId", "req-43");
        var clock = mock(Clock.class);
        when(clock.instant()).thenReturn(NOW);
        var timed = new StaffOrderService(orders, collections, refunds, users, clock);
        boolean request = row.equals("request");
        for (String status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY")) {
            clearAll();
            clearInvocations(clock);
            var reason = status.equals("OUT_FOR_DELIVERY") ? CancellationRules.Reason.CUSTOMER_REQUEST
                    : CancellationRules.Reason.STORE_CAUSED;
            lockAssigned(status, 8, UUID.randomUUID());
            when(orders.cancellationRequested(id)).thenReturn(false);
            when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 19));
            stubDetail(9, status);

            var detail = request
                    ? timed.recordCancellationRequest(id,
                            new StaffOrderRequests.RequestCancellation(8, reason, "Customer called 10:05"), actor)
                    : timed.addCoordinationNote(id,
                            new StaffOrderRequests.CoordinationNote(8, "Customer called 10:05"), actor);

            assertThat(detail.status()).as(status).isEqualTo(status);
            InOrder order = inOrder(orders, clock);
            order.verify(orders).lockForReview(id);
            if (request) order.verify(orders).cancellationRequested(id);
            else order.verify(orders).cancellationNoteState(id);
            order.verify(clock).instant();
            if (request) {
                order.verify(orders).insertCancellationRequest(any(UUID.class), eq(id), eq(reason),
                        eq("Customer called 10:05"), eq(9L), eq(actor), eq(STORED), eq("req-43"));
            } else {
                order.verify(orders).insertCancellationNote(any(UUID.class), eq(id), eq("Customer called 10:05"),
                        eq(9L), eq(actor), eq(STORED), eq("req-43"));
            }
            order.verify(orders).bumpVersion(id);
            order.verify(orders).header(id);
            assertThat(written()).as(status).containsExactly(
                    request ? "insertCancellationRequest" : "insertCancellationNote", "bumpVersion");
            verifyNoInteractions(users);
        }
    }

    // Ticket 43 U-B4 (D3, D19)
    @Test
    void aSecondRequestANoteWithoutARequestAndThe21stNoteAreStale() {
        lockAssigned("OUT_FOR_DELIVERY", 6, UUID.randomUUID());
        when(orders.cancellationRequested(id)).thenReturn(true);
        assertStaleAndOnlyReads(Command.recordCancellationRequest, "a second request");

        clearAll();
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(false, 0));
        assertStaleAndOnlyReads(Command.addCoordinationNote, "no request");

        clearAll();
        when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 20));
        assertStaleAndOnlyReads(Command.addCoordinationNote, "the 21st note");
    }

    // ---- collection record and void

    // Ticket 42 U-B3 (C7, D9, D17): one row and the version bump at one instant, nothing else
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
        assertThat(written()).containsExactly("bumpVersion", "insert");
        verifyNoInteractions(users);
    }

    // Ticket 42 U-B3 (D6, D7, OD3, OD5); Ticket 39 (T37-D7, C4): the time bounds and the note rule after the lock,
    // against the one now and the payable read then
    @Test
    void theTimeBoundsAndTheNoteRuleAreCheckedAfterTheLockAndWriteNothing() {
        lockForCollection("DELIVERED", 12, null);
        Instant floor = PICKUP.truncatedTo(ChronoUnit.MINUTES);
        assertCollectionRefused(PAYABLE, floor.minusNanos(1000));
        InOrder order = inOrder(orders, collections);
        order.verify(orders).lockForCollection(id);
        order.verify(collections).active(id);
        order.verify(orders).payable(id);
        assertCollectionRefused(PAYABLE, STORED.plusNanos(1000));
        for (String sent : new String[] {"67.24", "67.26", "672.50"}) {
            assertCollectionRefused(new BigDecimal(sent), PICKUP);
        }

        stubDetail(13, "DELIVERED");
        service.recordCollection(id, 12, new BigDecimal("67.25"), floor, null, actor);
        service.recordCollection(id, 12, new BigDecimal("67.250"), STORED, null, actor);
        service.recordCollection(id, 12, new BigDecimal("60.00"), STORED, "Short by 7.25", actor);
        verify(collections, times(3)).insert(any(UUID.class), eq(id), any(), any(), any(), eq(13L), eq(actor),
                eq(STORED), isNull());

        clearAll();
        when(orders.payable(id)).thenReturn(new BigDecimal("50.00"));
        assertCollectionRefused(new BigDecimal("49.00"), PICKUP.plusSeconds(60));
        service.recordCollection(id, 12, new BigDecimal("50.00"), PICKUP.plusSeconds(60), null, actor);
        verify(orders, times(1)).bumpVersion(id);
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
        order.verify(collections).insert(any(UUID.class), eq(id), eq(new BigDecimal("316.00")), eq(PICKUP),
                eq("Paid extra"), eq(13L), eq(actor), eq(STORED), eq("req-35"));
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

    // Ticket 42 U-B3 (D8, OD6); Ticket 35 (section 5.1, OD17): only a pending excess request is withdrawn
    @Test
    void aVoidWritesItsColumnsAndTheBumpAndWithdrawsOnlyAPendingExcessRequest() {
        lockForCollection("DELIVERED", 13, PAYABLE);
        stubDetail(14, "DELIVERED");
        for (var open : List.of(Optional.<RefundRequestRepository.OpenRequest>empty(),
                Optional.of(pending(RefundRules.EXCESS, "248.75")),
                Optional.of(pending(RefundRules.CUSTOMER, "1040.00")))) {
            clearAll();
            when(refunds.open(id)).thenReturn(open);
            boolean withdraws = open.map(request -> RefundRules.EXCESS.equals(request.source())).orElse(false);

            service.voidCollection(id, 13, "Typed the wrong amount.", actor);

            InOrder order = inOrder(orders, collections, refunds);
            order.verify(orders).lockForCollection(id);
            order.verify(collections).active(id);
            order.verify(refunds).open(id);
            order.verify(orders).bumpVersion(id);
            if (withdraws) order.verify(refunds).withdrawPending(id, actor, STORED, 14L);
            order.verify(collections).voidActive(id, 14L, actor, STORED, "Typed the wrong amount.");
            order.verify(orders).header(id);
            assertThat(written()).as(open.toString()).isEqualTo(withdraws
                    ? List.of("bumpVersion", "withdrawPending", "voidActive") : List.of("bumpVersion", "voidActive"));
        }
    }

    // Ticket 35 U-B3 (OD16); Ticket 36 D13: an approved obligation or anything already recorded refuses the void
    @Test
    void aVoidIsRefusedWithAnApprovedObligationOrARecordedRefund() {
        lockForCollection("DELIVERED", 13, new BigDecimal("316.00"));
        when(refunds.open(id)).thenReturn(Optional.of(approved("200.00")));
        assertThatThrownBy(() -> service.voidCollection(id, 13, "Reason", actor))
                .isInstanceOf(InvalidRequestException.class);
        assertOnlyReads("approved obligation");

        clearAll();
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "1040.00")));
        when(refunds.completedSum(id)).thenReturn(new BigDecimal("100.00"));
        assertThatThrownBy(() -> service.voidCollection(id, 13, "Reason", actor))
                .isInstanceOf(InvalidRequestException.class);
        assertOnlyReads("recorded refund");
    }

    // ---- refund review

    // Ticket 35 U-B3 (D19, OD23); Ticket 36 D12: floor = the unreturned excess, cap = collected - recorded
    @Test
    void aRefundApprovalStaysBetweenItsFloorAndTheCollectedRest() {
        lockForRefundReview(4, null);
        when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "1040.00")));
        when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
        assertApprovalRefused("248.74");
        assertApprovalRefused("316.01");
        when(refunds.excessOpenedForActive(id)).thenReturn(true);
        assertApprovalRefused("316.01");
        // No active collection leaves a cap of 0: only a rejection.
        when(collections.active(id)).thenReturn(null);
        assertApprovalRefused("0.01");

        when(refunds.excessOpenedForActive(id)).thenReturn(false);
        when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
        when(refunds.completedSum(id)).thenReturn(new BigDecimal("100.00"));
        assertApprovalRefused("148.74");
        assertApprovalRefused("216.01");
        stubDetail(5, "DELIVERED");
        for (String amount : new String[] {"148.75", "216.00"}) {
            service.reviewRefund(id, approve(4, amount), actor);
            verify(refunds).approve(any(), eq(new BigDecimal(amount)), eq("Reason"), eq(actor), eq(STORED), eq(5L));
        }
    }

    // Ticket 35 U-B3 (A4, OD13): the own Order is refused before the version is compared, even at a stale version
    @Test
    void theOwnOrderIsRefusedBeforeTheVersionForRefundReviewAndRecord() {
        lockForRefundReview(4, actor);
        for (long version : new long[] {3, 4}) {
            assertThatThrownBy(() -> service.reviewRefund(id, reject(version), actor)).as("review at " + version)
                    .isExactlyInstanceOf(OwnOrderRefundReviewException.class);
            assertThatThrownBy(() -> service.recordRefund(id, recordBody(version, "1.00", TODAY, null), actor))
                    .as("record at " + version).isExactlyInstanceOf(OwnOrderRefundReviewException.class);
        }
        verify(refunds, never()).open(any());
        assertOnlyReads("own Order");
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
        assertThat(written()).containsExactly("approve", "bumpVersion", "insertOutbox");

        // Once an excess request was opened for the active collection, the floor of a customer request is 0.01.
        clearAll();
        when(refunds.excessOpenedForActive(id)).thenReturn(true);
        service.reviewRefund(id, approve(4, "0.01"), actor);
        verify(refunds).approve(requestId, new BigDecimal("0.01"), "Reason", actor, STORED, 5L);
        verify(orders).bumpVersion(id);

        // An excess request needs no excess check for its floor (0.01) and an approval opens nothing more (OD21).
        clearAll();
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

    // ---- refund record (Ticket 36 U-B3: A6, D5, D6, D7, D15)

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
        assertThat(written()).containsExactly("insertRefund", "complete", "bumpVersion", "insertOutbox");
    }

    @Test
    void anApprovedRequestWithoutAnActiveCollectionIsAnInternalFaultBeforeTheDateIsChecked() {
        stubRecord("200.00", "67.25", "0.00");
        when(collections.activeCollection(id)).thenReturn(null);
        // an invalid amount and date too: the invariant fault wins, with nothing written
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "999.00", LocalDate.of(2020, 1, 1), null),
                actor)).isInstanceOf(IllegalStateException.class);
        verify(refunds, never()).completedSum(any());
        assertOnlyReads("no active collection");
    }

    @Test
    void theRecordedTotalNeverExceedsTheCollectionEvenWhenTheOtherRulesPass() {
        // R 300 of C 316 with a 200 approval: the rules allow 200, the sum backstop (D6) refuses it as a fault
        stubRecord("200.00", "316.00", "300.00");
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, "200.00", TODAY, null), actor))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("200").hasMessageNotContaining("300");
        assertOnlyReads("above the collection");
        // exactly C is allowed
        clearAll();
        stubRecord("216.00", "316.00", "100.00");
        service.recordRefund(id, recordBody(4, "216.00", TODAY, null), actor);
        verify(refunds).complete(any());
    }

    // D5, D7: collected 316.00 against a payable total 67.25 leaves an excess of 248.75
    @Test
    void aRefundRecordIsAcceptedOnlyWithinItsAmountAndDateBounds() {
        UUID requestId = stubRecord("316.00", "316.00", "0.00");
        assertRefundRecordRefused("248.74", TODAY, "Why");
        assertRefundRecordRefused("316.01", TODAY, "Why");
        assertRefundRecordRefused("300.00", TODAY, null);
        // The collection was 8 Dec 10:30 and now is 8 Dec 11:10 in Dhaka: only that day is allowed.
        assertRefundRecordRefused("316.00", LocalDate.of(2026, 12, 7), null);
        assertRefundRecordRefused("316.00", LocalDate.of(2026, 12, 9), null);
        service.recordRefund(id, recordBody(4, "248.75", TODAY, "Why"), actor);
        verify(refunds).insertRefund(any(UUID.class), eq(id), eq(requestId), eq(new BigDecimal("248.75")), eq(TODAY),
                eq("Cash receipt 0142"), eq("Why"), eq(actor), eq(STORED), eq(5L), isNull());
        service.recordRefund(id, recordBody(4, "316.00", TODAY, null), actor);
        verify(refunds, times(2)).complete(requestId);

        // An approval below the excess is the floor and must be recorded in full.
        clearAll();
        stubRecord("100.00", "316.00", "0.00");
        assertRefundRecordRefused("99.99", TODAY, "Why");
        service.recordRefund(id, recordBody(4, "100.00", TODAY, null), actor);
        verify(refunds).complete(any());

        // The recorded total feeds the floor: 100.00 recorded leaves 148.75 unreturned.
        clearAll();
        stubRecord("200.00", "316.00", "100.00");
        assertRefundRecordRefused("148.74", TODAY, "Why");
        service.recordRefund(id, recordBody(4, "148.75", TODAY, "Why"), actor);
        verify(refunds).complete(any());
    }

    // Ticket 42 D18, Ticket 39 C4 and Ticket 35 D18: neither the amount nor the customer's id
    @Test
    void theLockAndRequestTextFormsHoldNoAmountOrCustomer() {
        var collection = new StaffOrderRepository.CollectionLock("DELIVERED", 12, PICKUP);
        assertThat(collection.toString())
                .isEqualTo("CollectionLock[status=DELIVERED, version=12, dispatchedAt=" + PICKUP + "]")
                .doesNotContain("67.25");
        UUID customer = UUID.randomUUID();
        assertThat(new StaffOrderRepository.RefundReviewLock(collection, customer).toString())
                .isEqualTo("RefundReviewLock[" + collection + "]")
                .doesNotContain("67.25", customer.toString());
        assertThat(pending(RefundRules.CUSTOMER, "1040.00").toString())
                .isEqualTo("OpenRequest[source=CUSTOMER, state=PENDING_REVIEW]");
        assertThat(approve(4, "1040.00").toString()).doesNotContain("1040", "Reason");
    }

    // ---- support cancellation and revision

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
            verifyReread(order);
            verifyNoMoreInteractions(orders);
            verifyNoInteractions(users);
            clearInvocations(orders);
        }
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

    // Ticket 39 U-B5 (D3, D4, D9): lock, then the clock, then the inputs, then the writes at one time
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
        assertThat(written()).containsExactly("insertRevision", "insertRevisionLines", "markRevised", "insertOutbox");

        // A change of unflagged lines only is not material.
        clearAll();
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        inputs(1, line(1, 3, true), line(2, 2, false));
        service.revise(id, new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(2, 0)), "Agreed"), actor);
        verify(orders).markRevised(id, false);
        assertThat(written()).containsExactly("insertRevision", "insertRevisionLines", "markRevised", "insertOutbox");
    }

    // Ticket 39 U-B5 (D12): the cap is checked before the content
    @Test
    void aRevisionAtTheCapOrWithABadChangeWritesNothing() {
        lockForReview("PLACED", 6, 1, ReviewState.NOT_REQUIRED);
        var bad = new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(9, 0)), "Agreed");
        inputs(21, line(1, 3, false));
        assertThatThrownBy(() -> service.revise(id, bad, actor)).isInstanceOf(StaleUpdateException.class);
        assertOnlyReads("at the cap");

        inputs(20, line(1, 3, false));
        assertThatThrownBy(() -> service.revise(id, bad, actor)).isInstanceOf(InvalidRequestException.class);
        assertOnlyReads("a bad change");

        stubDetail(7, "PLACED");
        service.revise(id, new StaffOrderRequests.Revise(6, List.of(new RevisionRules.Change(1, 1)), "Agreed"), actor);
        verify(orders).insertRevision(any(), eq(id), eq(21), eq(7L), any(), any(), any(), any(), any());
    }

    // ---- helpers

    private void call(Command command, long version) {
        switch (command) {
            case confirm -> service.confirm(id, version, actor);
            case approve -> service.approve(id, version, actor);
            case reject -> service.reject(id, version, "Reason", actor);
            case ready -> service.ready(id, version, person, actor);
            case reassign -> service.reassign(id, version, person, actor);
            case retry -> service.retry(id, version, person, actor);
            case returned -> service.returned(id, version, actor);
            case recordFailed -> service.recordFailed(id, version, "Note", actor);
            case cancel -> service.cancel(id, version, "Reason", actor);
            // The content of the last five alone would be refused as invalid: a stale Order must win.
            case revise -> service.revise(id, new StaffOrderRequests.Revise(version,
                    List.of(new RevisionRules.Change(99, 0)), "Agreed"), actor);
            case recordCancellationRequest -> service.recordCancellationRequest(id,
                    new StaffOrderRequests.RequestCancellation(version, CancellationRules.Reason.STORE_CAUSED, "Note"),
                    actor);
            case addCoordinationNote -> service.addCoordinationNote(id,
                    new StaffOrderRequests.CoordinationNote(version, "Note"), actor);
            case recordCollection -> service.recordCollection(id, version, new BigDecimal("60.00"),
                    NOW.plusSeconds(60), null, actor);
            case voidCollection -> service.voidCollection(id, version, "Reason", actor);
            case reviewRefund -> service.reviewRefund(id, approve(version, "9999.00"), actor);
            case recordRefund -> service.recordRefund(id, recordBody(version, "9999.00", TODAY, "Why"), actor);
        }
    }

    private static String acceptedStatus(Command command) {
        return switch (command) {
            case confirm -> "PLACED";
            case approve, reject, ready -> "CONFIRMED";
            case reassign, cancel, revise -> "READY_FOR_DELIVERY";
            case retry, returned -> "FAILED_DELIVERY";
            case recordFailed, recordCancellationRequest, addCoordinationNote -> "OUT_FOR_DELIVERY";
            case recordCollection, voidCollection, reviewRefund, recordRefund -> "DELIVERED";
        };
    }

    /**
     * Stubs the Order in {@code status} at {@code version} with everything else {@code command} needs to be accepted;
     * the refund commands only ever see a Delivered Order.
     */
    private void stubAccepted(Command command, String status, long version) {
        switch (command) {
            case confirm -> when(orders.lockForConfirm(id))
                    .thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock(status, version, true)));
            case approve, reject -> lockForReview(status, version, 1, ReviewState.PENDING);
            case ready, reassign, retry -> {
                lockAssigned(status, version, UUID.randomUUID());
                eligible(person);
            }
            // The unstubbed assignee is unknown, so no longer eligible.
            case returned, recordFailed, cancel, recordCancellationRequest ->
                    lockAssigned(status, version, UUID.randomUUID());
            case revise -> {
                lockAssigned(status, version, null);
                inputs(1, line(1, 3, false));
            }
            case addCoordinationNote -> {
                lockAssigned(status, version, UUID.randomUUID());
                when(orders.cancellationNoteState(id)).thenReturn(new StaffOrderRepository.NoteState(true, 1));
            }
            case recordCollection -> lockForCollection(status, version, null);
            case voidCollection -> lockForCollection(status, version, PAYABLE);
            case reviewRefund -> {
                lockForRefundReview(version, null);
                when(refunds.open(id)).thenReturn(Optional.of(pending(RefundRules.CUSTOMER, "316.00")));
                when(collections.active(id)).thenReturn(new BigDecimal("316.00"));
            }
            case recordRefund -> {
                lockForRefundReview(version, null);
                when(refunds.open(id)).thenReturn(Optional.of(approved("200.00")));
                when(collections.activeCollection(id)).thenReturn(new CodCollectionRepository.ActiveCollection(
                        new BigDecimal("316.00"), COLLECTED));
            }
        }
    }

    private void assertStaleAndOnlyReads(Command command, String row) {
        assertThatThrownBy(() -> call(command, 6)).as(row).isInstanceOf(StaleUpdateException.class);
        assertOnlyReads(row);
    }

    /** Stale, with nothing written, no users row read and neither the payable nor the revision inputs read. */
    private void assertRefusedAsStale(Command command, long version, String row) {
        assertThatThrownBy(() -> call(command, version)).as(row).isInstanceOf(StaleUpdateException.class);
        assertOnlyReads(row);
        verifyNoInteractions(users);
        verify(orders, never()).payable(any());
        verify(orders, never()).revisionInputs(any());
    }

    /** Every repository call since the last {@link #clearAll} that is not a read, in call order. */
    private List<String> written() {
        return Stream.of(orders, collections, refunds)
                .flatMap(repository -> mockingDetails(repository).getInvocations().stream())
                .sorted(Comparator.comparingInt(Invocation::getSequenceNumber))
                .map(call -> call.getMethod().getName())
                .filter(name -> !READS.contains(name) && !DETAIL_READS.contains(name))
                .toList();
    }

    /** Only the reads a refusal may make: no write, and no re-read of the detail. */
    private void assertOnlyReads(String row) {
        assertThat(Stream.of(orders, collections, refunds)
                .flatMap(repository -> mockingDetails(repository).getInvocations().stream())
                .map(call -> call.getMethod().getName())).as(row).allMatch(READS::contains);
    }

    private void clearAll() {
        clearInvocations(orders, collections, refunds, users);
    }

    private void verifyReread(InOrder order) {
        order.verify(orders).header(id);
        order.verify(orders).lines(id);
        order.verify(orders).history(id);
        order.verify(orders).reviews(id);
        order.verify(orders).assignments(id);
        order.verify(orders).revisions(id);
    }

    private void assertCollectionRefused(BigDecimal amount, Instant at) {
        var row = amount + " at " + at;
        assertThatThrownBy(() -> service.recordCollection(id, 12, amount, at, null, actor)).as(row)
                .isInstanceOf(InvalidRequestException.class);
        assertOnlyReads(row);
    }

    private void assertApprovalRefused(String amount) {
        clearAll();
        assertThatThrownBy(() -> service.reviewRefund(id, approve(4, amount), actor)).as(amount)
                .isInstanceOf(InvalidRequestException.class);
        assertOnlyReads(amount);
    }

    private void assertRefundRecordRefused(String amount, LocalDate on, String note) {
        var row = amount + " on " + on + " " + note;
        assertThatThrownBy(() -> service.recordRefund(id, recordBody(4, amount, on, note), actor)).as(row)
                .isInstanceOf(InvalidRequestException.class);
        assertOnlyReads(row);
    }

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

    private static StaffOrderRequests.RefundRecordBody recordBody(long version, String amount, LocalDate on,
                                                                  String note) {
        return new StaffOrderRequests.RefundRecordBody(version, new BigDecimal(amount), on, "Cash receipt 0142", note);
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

    private static RefundRequestRepository.OpenRequest approved(String amount) {
        return new RefundRequestRepository.OpenRequest(UUID.randomUUID(), RefundRules.CUSTOMER, RefundRules.APPROVED,
                new BigDecimal("316.00"), new BigDecimal(amount));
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

    private void lockForReview(String status, long version, int revision, ReviewState state) {
        when(orders.lockForReview(id))
                .thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(status, version, revision, null)));
        when(orders.reviewState(id, revision)).thenReturn(state);
    }

    private void lockAssigned(String status, long version, UUID assignee) {
        when(orders.lockForReview(id))
                .thenReturn(Optional.of(new StaffOrderRepository.ReviewLock(status, version, 1, assignee)));
    }

    private void eligible(UUID userId) {
        when(users.findByIdForShare(userId)).thenReturn(Optional.of(user(UserRole.DELIVERY_PERSON,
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

    private void inputs(int revisionNumber, RevisionRules.CurrentLine... lines) {
        when(orders.revisionInputs(id)).thenReturn(new StaffOrderRepository.RevisionInputs(List.of(lines),
                new BigDecimal("17.25"), revisionNumber));
    }

    private static RevisionRules.CurrentLine line(int line, int quantity, boolean flagged) {
        return new RevisionRules.CurrentLine(line, quantity, new BigDecimal("27.00"), new BigDecimal("3.00"), flagged);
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
