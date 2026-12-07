package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** Ticket 33 U-B3: the service passes only the principal's id, pages by a {@code long} offset and guards the count. */
class OrderHistoryServiceTest {
    private final UUID owner = UUID.randomUUID();
    private final OrderHistoryRepository orders = mock(OrderHistoryRepository.class);
    private final OrderHistoryService service = new OrderHistoryService(orders);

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
        verifyNoMoreInteractions(orders);
    }

    // U-B3
    @Test
    void aFoundOrderReadsTheLinesOfThatOrderOnly() {
        UUID id = UUID.randomUUID();
        var order = new OrderHistoryViews.OrderDetail(id, "MW-7K3Q-92XD", "PLACED", "COD", "2026-12-06T09:15:30Z",
                List.of(), new OrderHistoryViews.Summary("54.00", "0.00", "17.25", "71.25"),
                new OrderHistoryViews.Delivery("Recipient", "01712345678", "House 12", "Dhaka"));
        var line = OrderHistoryViews.OrderLine.of("Napa", "Strip", 2, new BigDecimal("27.00"), new BigDecimal("54.00"));
        when(orders.find(owner, id)).thenReturn(Optional.of(order));
        when(orders.lines(id)).thenReturn(List.of(line));

        assertThat(service.detail(owner, id)).isEqualTo(order.withLines(List.of(line)));
        verify(orders).find(owner, id);
        verify(orders).lines(id);
        verifyNoMoreInteractions(orders);
    }
}
