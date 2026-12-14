package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.web.StaleUpdateException;
import org.junit.jupiter.api.Test;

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
 * Ticket 33 U-B3: the service passes only the principal's id, pages by a {@code long} offset and guards the count.
 * Ticket 38 U-B4: the detail's {@code cancellation} follows the cutoff (the list reads none), and the owner's
 * cancellation locks the owned Order, then reads the cutoff, refuses as stale with nothing written and writes one
 * customer cancellation at one time. Ticket 35 U-B4: a found Order gains its customer {@code payment} from two reads; an
 * absent one reads nothing more.
 */
class OrderHistoryServiceTest {
    private final UUID owner = UUID.randomUUID();
    private final OrderHistoryRepository orders = mock(OrderHistoryRepository.class);
    private final CodCollectionRepository collections = mock(CodCollectionRepository.class);
    private final RefundRequestRepository refunds = mock(RefundRequestRepository.class);
    private static final Instant NOW = Instant.parse("2026-12-13T08:00:00.123456789Z");
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private final StaffOrderRepository writes = mock(StaffOrderRepository.class);
    private final OrderHistoryService service = new OrderHistoryService(orders, settings,
            new CustomerCancellation(writes, settings, Clock.fixed(NOW, ZoneOffset.UTC)),
            new CustomerPayments(collections, refunds));

    /** Ticket 36: no Refund recorded and no request unless a test says so. */
    @org.junit.jupiter.api.BeforeEach
    void noRefund() {
        when(refunds.latestVisible(any())).thenReturn(new RefundRequestRepository.Visible(null, new BigDecimal("0.00")));
    }

    // U-B3
    @Test
    void aPageReadsTheOwnersCountThenTheOwnersPage() {
        var item = OrderHistoryViews.OrderListItem.of(UUID.randomUUID(), "MW-7K3Q-92XD", "PLACED",
                Instant.parse("2026-12-06T09:15:30Z"), new BigDecimal("206.25"));
        when(orders.count(owner)).thenReturn(23L);
        when(orders.page(owner, 20L, 20)).thenReturn(List.of(item));

        assertThat(service.page(owner, 1)).isEqualTo(new OrderHistoryViews.OrderPage(List.of(item), 1, 20, 23));
        verify(orders).count(owner);
        verify(orders).page(owner, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B3
    @Test
    void aPagePastTheEndSkipsThePageQueryAndKeepsTheTotal() {
        when(orders.count(owner)).thenReturn(20L);
        assertThat(service.page(owner, 1)).isEqualTo(new OrderHistoryViews.OrderPage(List.of(), 1, 20, 20));
        when(orders.count(owner)).thenReturn(0L);
        assertThat(service.page(owner, 0)).isEqualTo(new OrderHistoryViews.OrderPage(List.of(), 0, 20, 0));
        verify(orders, never()).page(any(), anyLong(), anyInt());
        verifyNoInteractions(settings);
    }

    // U-B3
    @Test
    void theLastValidPageNumberDoesNotOverflowTheOffset() {
        when(orders.count(owner)).thenReturn(20_000_000_000L);
        when(orders.page(owner, 19_999_999_980L, 20)).thenReturn(List.of());

        assertThat(service.page(owner, 999_999_999).page()).isEqualTo(999_999_999);
        verify(orders).page(owner, 19_999_999_980L, 20);
    }

    // U-B3
    @Test
    void anAbsentOrderIsNotFoundAndNoLinesAreRead() {
        UUID id = UUID.randomUUID();
        when(orders.find(owner, id)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.detail(owner, id)).isInstanceOf(OrderNotFoundException.class);
        verify(orders).find(owner, id);
        verifyNoMoreInteractions(orders, collections, refunds);
    }

    // U-B3
    @Test
    void aFoundOrderReadsTheLinesOfThatOrderOnly() {
        UUID id = UUID.randomUUID();
        var order = order(id, "PLACED");
        var line = OrderHistoryViews.OrderLine.of("Napa", "Strip", 2, 2, new BigDecimal("27.00"), new BigDecimal("54.00"));
        when(orders.find(owner, id)).thenReturn(Optional.of(found(order, false)));
        when(orders.lines(id)).thenReturn(List.of(line));
        when(settings.cancellationCutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY);
        when(collections.active(id)).thenReturn(new BigDecimal("71.25"));
        when(refunds.latestVisible(id)).thenReturn(new RefundRequestRepository.Visible(null, new BigDecimal("0.00")));

        assertThat(service.detail(owner, id)).isEqualTo(order.withLines(List.of(line))
                .withCancellation(CancellationRules.Option.SELF_SERVICE)
                .withPayment(new OrderHistoryViews.CustomerPayment("71.25", "0.00", true, null)));
        verify(orders).find(owner, id);
        verify(orders).lines(id);
        verify(collections).active(id);
        verify(refunds).latestVisible(id);
        verifyNoMoreInteractions(orders, collections, refunds);
    }

    // Ticket 36 U-B4 (A4): the recorded total and the money date reach the customer; C - R > 0 keeps the button
    @Test
    void aRefundedOrderCarriesTheRecordedTotalAndTheMoneyDate() {
        UUID id = UUID.randomUUID();
        var order = order(id, "DELIVERED");
        when(orders.find(owner, id)).thenReturn(Optional.of(found(order, false)));
        when(orders.lines(id)).thenReturn(List.of());
        when(settings.cancellationCutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY);
        when(collections.active(id)).thenReturn(new BigDecimal("1040.00"));
        var refund = OrderHistoryViews.CustomerRefund.of(RefundRules.COMPLETED, new BigDecimal("300.00"), "Wrong strip",
                null, java.time.Instant.parse("2026-12-06T10:00:00Z"), "ignored", new BigDecimal("250.00"),
                "2026-12-13");
        when(refunds.latestVisible(id)).thenReturn(new RefundRequestRepository.Visible(refund,
                new BigDecimal("250.00")));

        var payment = service.detail(owner, id).payment();
        assertThat(payment).isEqualTo(new OrderHistoryViews.CustomerPayment("1040.00", "250.00", true, refund));
        assertThat(refund).isEqualTo(new OrderHistoryViews.CustomerRefund("REFUNDED", "250.00", "Wrong strip", null,
                "2026-12-06T10:00:00Z", null, "2026-12-13"));
    }

    // Ticket 38 U-B4
    @Test
    void theDetailsCancellationFollowsTheCurrentCutoff() {
        UUID id = UUID.randomUUID();
        when(orders.find(owner, id)).thenReturn(Optional.of(found(order(id, "CONFIRMED"), false)));
        when(orders.lines(id)).thenReturn(List.of());
        when(settings.cancellationCutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY, Cutoff.CONFIRMED);
        assertThat(service.detail(owner, id).cancellation()).isEqualTo("SELF_SERVICE");
        assertThat(service.detail(owner, id).cancellation()).isEqualTo("SUPPORT");
        verify(settings, never()).cutoffForCancel();
    }

    // Ticket 43 U-B5 (D9): REQUESTED only from Found.requested while Out or Failed; other statuses ignore the flag.
    @Test
    void anOpenCancellationRequestShowsRequestedOnlyAfterDispatch() {
        UUID id = UUID.randomUUID();
        when(orders.lines(id)).thenReturn(List.of());
        when(settings.cancellationCutoff()).thenReturn(Cutoff.CONFIRMED);
        for (var status : List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY")) {
            when(orders.find(owner, id)).thenReturn(Optional.of(found(order(id, status), true)));
            assertThat(service.detail(owner, id).cancellation()).as(status).isEqualTo("REQUESTED");
            when(orders.find(owner, id)).thenReturn(Optional.of(found(order(id, status), false)));
            assertThat(service.detail(owner, id).cancellation()).as(status + " without a request")
                    .isEqualTo("SUPPORT");
        }
        for (var status : List.of("CONFIRMED", "DELIVERED", "RETURNED", "CANCELLED")) {
            when(orders.find(owner, id)).thenReturn(Optional.of(found(order(id, status), true)));
            assertThat(service.detail(owner, id).cancellation()).as(status)
                    .isEqualTo(status.equals("CONFIRMED") ? "SUPPORT" : "NONE");
        }
    }

    // Ticket 38 U-B4
    @Test
    void anOwnerCancellationLocksTheOwnedOrderThenReadsTheCutoffAndWritesOneCustomerCancellation() {
        UUID id = UUID.randomUUID();
        when(orders.lockOwned(id, owner)).thenReturn(Optional.of(new OrderHistoryViews.Locked("PLACED", 1)));
        when(settings.cutoffForCancel()).thenReturn(Cutoff.CONFIRMED);
        when(orders.find(owner, id)).thenReturn(Optional.of(found(order(id, "CANCELLED"), false)));
        when(orders.lines(id)).thenReturn(List.of());

        var detail = service.cancel(owner, id);
        assertThat(detail.status()).isEqualTo("CANCELLED");
        assertThat(detail.cancellation()).isEqualTo("NONE");
        var now = Instant.parse("2026-12-13T08:00:00.123456Z");
        var order = inOrder(orders, settings, writes);
        order.verify(orders).lockOwned(id, owner);
        order.verify(settings).cutoffForCancel();
        order.verify(writes).markCancelled(id);
        order.verify(writes).insertStatusChange(any(UUID.class), eq(id), eq("PLACED"), eq("CANCELLED"), eq(2L),
                isNull(), eq(now), any(), isNull(), eq(true));
        order.verify(writes).insertOutbox(any(UUID.class), eq(id), eq("ORDER_CANCELLED"), eq(now));
        verify(settings, never()).cancellationCutoff();
    }

    // Ticket 38 U-B4
    @Test
    void everyRefusalIsStaleWithNothingWrittenAndAnUnownedOrderIsNotFound() {
        UUID id = UUID.randomUUID();
        // Past the cutoff, at the cutoff, after dispatch, terminal.
        var refused = List.of(new Object[] {"CONFIRMED", Cutoff.CONFIRMED},
                new Object[] {"READY_FOR_DELIVERY", Cutoff.READY_FOR_DELIVERY},
                new Object[] {"OUT_FOR_DELIVERY", Cutoff.OUT_FOR_DELIVERY},
                new Object[] {"FAILED_DELIVERY", Cutoff.OUT_FOR_DELIVERY},
                new Object[] {"CANCELLED", Cutoff.OUT_FOR_DELIVERY});
        for (Object[] row : refused) {
            when(orders.lockOwned(id, owner)).thenReturn(Optional.of(new OrderHistoryViews.Locked((String) row[0], 3)));
            when(settings.cutoffForCancel()).thenReturn((Cutoff) row[1]);
            assertThatThrownBy(() -> service.cancel(owner, id)).as(row[0] + " " + row[1])
                    .isInstanceOf(StaleUpdateException.class);
        }
        UUID foreign = UUID.randomUUID();
        when(orders.lockOwned(foreign, owner)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.cancel(owner, foreign)).isInstanceOf(OrderNotFoundException.class);
        verifyNoInteractions(writes);
        verify(orders, never()).find(any(), any());
    }

    private static OrderHistoryRepository.Found found(OrderHistoryViews.OrderDetail order, boolean requested) {
        return new OrderHistoryRepository.Found(order, requested);
    }

    private static OrderHistoryViews.OrderDetail order(UUID id, String status) {
        return new OrderHistoryViews.OrderDetail(id, "MW-7K3Q-92XD", status, null, "COD", "2026-12-06T09:15:30Z",
                List.of(), new OrderHistoryViews.Summary("54.00", "0.00", "17.25", "71.25", "71.25"),
                new OrderHistoryViews.Delivery("Recipient", "01712345678", "House 12", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE);
    }
}
