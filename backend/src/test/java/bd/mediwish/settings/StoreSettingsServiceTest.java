package bd.mediwish.settings;

import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Ticket 32 U1 (plan D1, D2): a change writes the value, time and Admin under the row lock; the same value writes nothing. */
class StoreSettingsServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-09T05:10:02.000001789Z");
    private final StoreSettingsRepository repository = mock(StoreSettingsRepository.class);
    private final StoreSettingsService service = new StoreSettingsService(repository,
            mock(PlatformTransactionManager.class), Clock.fixed(NOW, ZoneOffset.UTC));
    private final UUID admin = UUID.randomUUID();

    @Test
    void aChangeWritesTheValueTimeAndAdmin() {
        when(repository.lockGuestPasswordEmailEnabled()).thenReturn(false);
        assertThat(service.setGuestPasswordEmail(admin, true)).isTrue();
        var order = inOrder(repository);
        order.verify(repository).lockGuestPasswordEmailEnabled();
        order.verify(repository).setGuestPasswordEmail(true, Instant.parse("2026-12-09T05:10:02.000001Z"), admin);
    }

    @Test
    void theSameValueWritesNothing() {
        when(repository.lockGuestPasswordEmailEnabled()).thenReturn(true);
        assertThat(service.setGuestPasswordEmail(admin, true)).isTrue();
        when(repository.lockGuestPasswordEmailEnabled()).thenReturn(false);
        assertThat(service.setGuestPasswordEmail(admin, false)).isFalse();
        verify(repository, never()).setGuestPasswordEmail(anyBoolean(), any(), any());
    }

    @Test
    void theReadAnswersTheStoredValue() {
        when(repository.guestPasswordEmailEnabled()).thenReturn(false, true);
        assertThat(service.guestPasswordEmailEnabled()).isFalse();
        assertThat(service.guestPasswordEmailEnabled()).isTrue();
    }
}
