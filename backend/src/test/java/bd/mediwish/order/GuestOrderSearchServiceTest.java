package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** Ticket 44 U1: the search reads the count then the page by a {@code long} offset, and skips the page past the end. */
class GuestOrderSearchServiceTest {
    private static final String MOBILE = "01711000000";
    private final GuestOrderSearchRepository orders = mock(GuestOrderSearchRepository.class);
    private final GuestOrderSearchService service = new GuestOrderSearchService(orders);

    @Test
    void aPageReadsTheCountThenThePageOfTwentyAtTheOffset() {
        var item = GuestOrderSearchViews.Item.of(UUID.randomUUID(), "MW-7K3Q-92XD",
                Instant.parse("2026-12-08T04:42:10.123456Z"), "Nusrat Jahan", MOBILE, "PLACED", new BigDecimal("12"));
        when(orders.count(MOBILE, null)).thenReturn(23L);
        when(orders.page(MOBILE, null, 20L, 20)).thenReturn(List.of(item));

        assertThat(service.search(new GuestOrderSearchRequests.Search(MOBILE, null, 1)))
                .isEqualTo(new GuestOrderSearchViews.Page(List.of(item), 1, 20, 23));
        verify(orders).count(MOBILE, null);
        verify(orders).page(MOBILE, null, 20L, 20);
        verifyNoMoreInteractions(orders);
    }

    @Test
    void aPagePastTheEndSkipsThePageQueryAndTheLastPageDoesNotOverflow() {
        when(orders.count(null, null)).thenReturn(20L);
        assertThat(service.search(new GuestOrderSearchRequests.Search(null, null, 1)))
                .isEqualTo(new GuestOrderSearchViews.Page(List.of(), 1, 20, 20));
        verify(orders, never()).page(any(), any(), anyLong(), anyInt());

        when(orders.count(null, "MW-7K3Q-92XD")).thenReturn(20_000_000_000L);
        when(orders.page(null, "MW-7K3Q-92XD", 19_999_999_980L, 20)).thenReturn(List.of());
        assertThat(service.search(new GuestOrderSearchRequests.Search(null, "MW-7K3Q-92XD", 999_999_999)).page())
                .isEqualTo(999_999_999);
        verify(orders).page(null, "MW-7K3Q-92XD", 19_999_999_980L, 20);
    }
}
