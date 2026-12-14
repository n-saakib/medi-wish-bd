package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.settings.Cutoff;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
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
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 35 U-B5: the account and guest submits over mocked repositories (A4, section 5.1): the lock before every read,
 * 404 for the account and 401 for the guest, an open request answered without a write, nothing refundable refused
 * with 409 and a new request written with its bump and one intent at one instant.
 */
class RefundServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-13T08:00:00.123456789Z");
    private static final Instant MICROS = Instant.parse("2026-12-13T08:00:00.123456Z");
    private final RefundRequestRepository refunds = mock(RefundRequestRepository.class);
    private final CodCollectionRepository collections = mock(CodCollectionRepository.class);
    private final StaffOrderRepository staffOrders = mock(StaffOrderRepository.class);
    private final OrderHistoryRepository orders = mock(OrderHistoryRepository.class);
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private final RefundService service = new RefundService(refunds, collections, staffOrders, orders,
            new CustomerPayments(collections, refunds), settings, Clock.fixed(NOW, ZoneOffset.UTC));
    private final UUID user = UUID.randomUUID();
    private final UUID order = UUID.randomUUID();

    @BeforeEach
    void stubCutoff() {
        when(settings.cancellationCutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY);
        when(refunds.completedSum(any())).thenReturn(new BigDecimal("0.00"));
        when(refunds.latestVisible(any())).thenReturn(new RefundRequestRepository.Visible(null, new BigDecimal("0.00")));
    }

    @AfterEach
    void clearMdc() {
        MDC.clear();
    }

    // U-B5
    @Test
    void anAccountSubmitOutsideTheUsersOrdersIsNotFoundBeforeAnyRead() {
        when(refunds.lockAccount(order, user)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.submitAccount(user, order, "Wrong strip"))
                .isInstanceOf(OrderNotFoundException.class);
        verify(refunds, never()).open(any());
        verifyNoInteractions(collections, staffOrders, orders);
        verifyNoWrite();
    }

    // U-B5
    @Test
    void aGuestSubmitWithoutTheGrantedOrderIsAuthenticationRequiredBeforeAnyRead() {
        when(refunds.lockGuest(order, 3)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.submitGuest(new GuestOrderAccess.Grant(order, 3), "Wrong strip"))
                .isInstanceOf(AuthenticationRequiredException.class);
        verify(refunds, never()).open(any());
        verifyNoInteractions(collections, staffOrders, orders);
        verifyNoWrite();
    }

    // U-B5 (D13): an open request is answered as is, without reading the collection or writing
    @Test
    void anOpenRequestIsAnsweredWithoutAWrite() {
        when(refunds.lockAccount(order, user)).thenReturn(Optional.of(4L));
        when(refunds.open(order)).thenReturn(Optional.of(new RefundRequestRepository.OpenRequest(UUID.randomUUID(),
                RefundRules.CUSTOMER, RefundRules.PENDING, new BigDecimal("1040.00"), null)));
        stubDetail();
        when(collections.active(order)).thenReturn(new BigDecimal("1040.00"));
        var refund = OrderHistoryViews.CustomerRefund.of(RefundRules.PENDING, null, "Wrong strip", null,
                MICROS, null, null, null);
        when(refunds.latestVisible(order)).thenReturn(new RefundRequestRepository.Visible(refund, new BigDecimal("0.00")));

        var detail = service.submitAccount(user, order, "Another reason");
        assertThat(detail.payment()).isEqualTo(new OrderHistoryViews.CustomerPayment("1040.00", "0.00", false, refund));
        verifyNoWrite();
        verify(refunds, never()).completedSum(order); // Ticket 36: the open case adds no read
    }

    // U-B5: nothing collected (or voided) is 409, nothing written
    @Test
    void nothingRefundableIsAStaleUpdate() {
        when(refunds.lockGuest(order, 2)).thenReturn(Optional.of(4L));
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(collections.active(order)).thenReturn(null);
        assertThatThrownBy(() -> service.submitGuest(new GuestOrderAccess.Grant(order, 2), "Wrong strip"))
                .isInstanceOf(StaleUpdateException.class);
        verifyNoWrite();
        verify(orders, never()).guestDetail(any(), anyInt());
    }

    // Ticket 36 U-B5 (D11): the request is C - R, and nothing is refundable once R = C
    @Test
    void aNewRequestIsForWhatIsLeftAfterTheRecordedRefunds() {
        when(refunds.lockAccount(order, user)).thenReturn(Optional.of(4L));
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(collections.active(order)).thenReturn(new BigDecimal("1040.00"));
        when(refunds.completedSum(order)).thenReturn(new BigDecimal("200.00"));
        stubDetail();

        service.submitAccount(user, order, "Wrong strip");
        InOrder sequence = inOrder(refunds, collections);
        sequence.verify(refunds).open(order);
        sequence.verify(collections).active(order);
        sequence.verify(refunds).completedSum(order);
        sequence.verify(refunds).insertCustomer(any(), eq(order), eq(new BigDecimal("840.00")), eq("Wrong strip"),
                eq(MICROS), eq(5L), eq(null));

        clearInvocations(refunds, staffOrders);
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(refunds.completedSum(order)).thenReturn(new BigDecimal("1040.00"));
        assertThatThrownBy(() -> service.submitAccount(user, order, "Wrong strip"))
                .isInstanceOf(StaleUpdateException.class);
        verifyNoWrite();
    }

    // U-B5: lock, open, collection, insert at version + 1, bump, intent, then the answer, at one instant
    @Test
    void aNewRequestIsWrittenWithItsBumpAndOneIntentAtOneInstant() {
        MDC.put("requestId", "req-35");
        when(refunds.lockAccount(order, user)).thenReturn(Optional.of(4L));
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(collections.active(order)).thenReturn(new BigDecimal("1040.00"));
        stubDetail();

        var detail = service.submitAccount(user, order, "Wrong strip");

        var id = ArgumentCaptor.forClass(UUID.class);
        InOrder sequence = inOrder(refunds, collections, staffOrders, orders);
        sequence.verify(refunds).lockAccount(order, user);
        sequence.verify(refunds).open(order);
        sequence.verify(collections).active(order);
        sequence.verify(refunds).insertCustomer(id.capture(), eq(order), eq(new BigDecimal("1040.00")),
                eq("Wrong strip"), eq(MICROS), eq(5L), eq("req-35"));
        sequence.verify(staffOrders).bumpVersion(order);
        sequence.verify(refunds).insertOutbox(any(), eq(order), eq(id.getValue()), eq("REFUND_REQUESTED"),
                eq(MICROS));
        sequence.verify(orders).find(user, order);
        assertThat(detail.lines()).hasSize(1);
        assertThat(detail.payment().paid()).isEqualTo("1040.00");
        // Ticket 38: the answer carries the cancellation option; a Delivered Order offers none.
        assertThat(detail.cancellation()).isEqualTo("NONE");
    }

    // U-B5: the guest answer is the tracked Order read at the grant's credential version
    @Test
    void aGuestSubmitAnswersTheTrackedOrder() {
        when(refunds.lockGuest(order, 2)).thenReturn(Optional.of(7L));
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(collections.active(order)).thenReturn(new BigDecimal("41.25"));
        when(orders.guestDetail(order, 2)).thenReturn(Optional.of(new OrderHistoryRepository.Found(detail(), false)));
        when(orders.lines(order)).thenReturn(lines());

        var tracked = service.submitGuest(new GuestOrderAccess.Grant(order, 2), "Wrong strip");
        verify(refunds).insertCustomer(any(), eq(order), eq(new BigDecimal("41.25")), eq("Wrong strip"), eq(MICROS),
                eq(8L), eq(null));
        assertThat(tracked.trackingNumber()).isEqualTo("MW-7K3Q-92XD");
        assertThat(tracked.cancellation()).isEqualTo("NONE");
        assertThat(tracked.toString()).doesNotContain(order.toString());
    }

    // Ticket 43 U-B5 (D9): the Found flag is not status-scoped, so an Order delivered despite a request still has none.
    @Test
    void aDeliveredOrderWithAnOldCancellationRequestStillOffersNoCancellation() {
        when(refunds.lockAccount(order, user)).thenReturn(Optional.of(4L));
        when(refunds.open(order)).thenReturn(Optional.empty());
        when(collections.active(order)).thenReturn(new BigDecimal("1040.00"));
        when(orders.find(user, order)).thenReturn(Optional.of(new OrderHistoryRepository.Found(detail(), true)));
        when(orders.lines(order)).thenReturn(lines());

        assertThat(service.submitAccount(user, order, "Wrong strip").cancellation()).isEqualTo("NONE");
    }

    private void stubDetail() {
        when(orders.find(user, order)).thenReturn(Optional.of(new OrderHistoryRepository.Found(detail(), false)));
        when(orders.lines(order)).thenReturn(lines());
    }

    private OrderHistoryViews.OrderDetail detail() {
        return new OrderHistoryViews.OrderDetail(order, "MW-7K3Q-92XD", "DELIVERED", null, "COD",
                "2026-12-08T09:41:12.123456Z", List.of(), new OrderHistoryViews.Summary("24.00", "0.00", "17.25",
                "41.25", "41.25"), new OrderHistoryViews.Delivery("Test Guest", "01711111111", "House 1", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE);
    }

    private static List<OrderHistoryViews.OrderLine> lines() {
        return List.of(OrderHistoryViews.OrderLine.of("Napa 500 mg", "Strip of 10", 2, 2, new BigDecimal("12.00"),
                new BigDecimal("24.00")));
    }

    private void verifyNoWrite() {
        verify(refunds, never()).insertCustomer(any(), any(), any(), any(), any(), anyLong(), any());
        verify(refunds, never()).insertOutbox(any(), any(), any(), anyString(), any());
        verify(staffOrders, never()).bumpVersion(any());
    }
}
