package bd.mediwish.order;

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
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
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
 * outbox row, then re-reads the Order.
 */
class StaffOrderServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-08T05:10:02.000001789Z");
    private static final Instant STORED = Instant.parse("2026-12-08T05:10:02.000001Z");
    private final UUID id = UUID.randomUUID();
    private final UUID actor = UUID.randomUUID();
    private final StaffOrderRepository orders = mock(StaffOrderRepository.class);
    private final StaffOrderService service = new StaffOrderService(orders, Clock.fixed(NOW, ZoneOffset.UTC));

    @AfterEach
    void clearMdc() {
        MDC.remove("requestId");
    }

    // U-B2
    @Test
    void aQueuePageReadsTheCountThenThePage() {
        var item = StaffOrderViews.QueueItem.of(id, "MW-7K3Q-92XD", STORED, true, "PLACED", false, "COD",
                new BigDecimal("67.25"));
        when(orders.count("PLACED")).thenReturn(23L);
        when(orders.page("PLACED", 20L, 20)).thenReturn(List.of(item));

        assertThat(service.queue("PLACED", 1)).isEqualTo(new StaffOrderViews.QueuePage(List.of(item), 1, 20, 23));
        verify(orders).count("PLACED");
        verify(orders).page("PLACED", 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aPagePastTheEndSkipsThePageQueryAndTheLastPageDoesNotOverflow() {
        when(orders.count(null)).thenReturn(20L);
        assertThat(service.queue(null, 1)).isEqualTo(new StaffOrderViews.QueuePage(List.of(), 1, 20, 20));
        verify(orders, never()).page(any(), anyLong(), anyInt());

        when(orders.count("CONFIRMED")).thenReturn(20_000_000_000L);
        when(orders.page("CONFIRMED", 19_999_999_980L, 20)).thenReturn(List.of());
        assertThat(service.queue("CONFIRMED", 999_999_999).page()).isEqualTo(999_999_999);
        verify(orders).page("CONFIRMED", 19_999_999_980L, 20);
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
        order.verify(orders).insertStatusChange(any(UUID.class), eq(id), eq(5L), eq(actor), eq(STORED), eq("req-34"));
        order.verify(orders).insertOutbox(any(UUID.class), eq(id), eq(STORED));
        order.verify(orders).header(id);
        order.verify(orders).lines(id);
        order.verify(orders).history(id);
        verifyNoMoreInteractions(orders);
    }

    // U-B2
    @Test
    void aGuestOrNoEmailOrderGetsNoOutboxRow() {
        when(orders.lockForConfirm(id)).thenReturn(Optional.of(new StaffOrderRepository.ConfirmLock("PLACED", 0, false)));
        stubDetail(1, "CONFIRMED");

        service.confirm(id, 0, actor);

        verify(orders).markConfirmed(id);
        verify(orders).insertStatusChange(any(UUID.class), eq(id), eq(1L), eq(actor), eq(STORED), isNull());
        verify(orders, never()).insertOutbox(any(), any(), any());
    }

    private void stubDetail(long version, String status) {
        var header = new StaffOrderViews.Header(id, "MW-7K3Q-92XD", version, true, status, "COD", STORED,
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Recipient", "01711111111", "House 4", "Dhaka"), 1);
        when(orders.header(id)).thenReturn(Optional.of(header));
        when(orders.lines(id)).thenReturn(List.of(StaffOrderViews.OrderLine.of("Napa", null, "Strip", 2,
                new BigDecimal("25.00"), new BigDecimal("50.00"), false)));
        when(orders.history(id)).thenReturn(List.of());
    }
}
