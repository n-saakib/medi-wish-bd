package bd.mediwish.settings;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import javax.sql.DataSource;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 32 U1 (plan D1, D2): a change writes the value, time and Admin under the row lock; the same value writes nothing.
 * Ticket 38 U-B3 (D6, D7, D20): a cutoff change locks the row before it reads the clock, then writes the value and one
 * audit row; the same value writes nothing; the guest email columns are untouched; {@code cutoffForCancel()} outside a
 * transaction is refused by the real proxy.
 */
class StoreSettingsServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-09T05:10:02.000001789Z");
    private final StoreSettingsRepository repository = mock(StoreSettingsRepository.class);
    private final Clock clock = spy(Clock.fixed(NOW, ZoneOffset.UTC));
    private final StoreSettingsService service = new StoreSettingsService(repository,
            mock(PlatformTransactionManager.class), clock);
    private final UUID admin = UUID.randomUUID();

    @AfterEach
    void clearRequestId() {
        MDC.remove("requestId");
    }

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

    // Ticket 38 U-B3
    @Test
    void aCutoffChangeLocksThenReadsTheClockThenWritesTheValueAndOneAuditRow() {
        MDC.put("requestId", "req-38");
        var changes = List.of(new StoreSettingsService.CutoffChange("2026-12-09T05:10:02.000001Z",
                Cutoff.READY_FOR_DELIVERY, Cutoff.CONFIRMED, "admin1"));
        when(repository.lockCutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY);
        when(repository.cutoff()).thenReturn(Cutoff.CONFIRMED);
        when(repository.cutoffChanges(20)).thenReturn(changes);

        assertThat(service.setCancellationCutoff(Cutoff.CONFIRMED, admin))
                .isEqualTo(new StoreSettingsService.CutoffSetting(Cutoff.CONFIRMED, changes));
        var order = inOrder(repository, clock);
        order.verify(repository).lockCutoff();
        order.verify(clock).instant();
        order.verify(repository).setCutoff(Cutoff.CONFIRMED);
        order.verify(repository).insertCutoffChange(any(UUID.class), eq(Cutoff.READY_FOR_DELIVERY),
                eq(Cutoff.CONFIRMED), eq(admin), eq(Instant.parse("2026-12-09T05:10:02.000001Z")), eq("req-38"));
        verify(repository, never()).setGuestPasswordEmail(anyBoolean(), any(), any());
        verify(repository, never()).lockGuestPasswordEmailEnabled();
    }

    // Ticket 38 U-B3
    @Test
    void theSameCutoffWritesNothingAndReadsNoClock() {
        when(repository.lockCutoff()).thenReturn(Cutoff.OUT_FOR_DELIVERY);
        when(repository.cutoff()).thenReturn(Cutoff.OUT_FOR_DELIVERY);
        when(repository.cutoffChanges(anyInt())).thenReturn(List.of());
        assertThat(service.setCancellationCutoff(Cutoff.OUT_FOR_DELIVERY, admin))
                .isEqualTo(new StoreSettingsService.CutoffSetting(Cutoff.OUT_FOR_DELIVERY, List.of()));
        verify(repository, never()).setCutoff(any());
        verify(repository, never()).insertCutoffChange(any(), any(), any(), any(), any(), any());
        verifyNoInteractions(clock);
    }

    // Ticket 38 U-B3 (D20)
    @Test
    void theSettingReadAnswersTheCutoffAndTheNewestTwentyChanges() {
        when(repository.cutoff()).thenReturn(Cutoff.READY_FOR_DELIVERY);
        when(repository.cutoffChanges(20)).thenReturn(List.of());
        assertThat(service.cancellationCutoffSetting())
                .isEqualTo(new StoreSettingsService.CutoffSetting(Cutoff.READY_FOR_DELIVERY, List.of()));
        assertThat(StoreSettingsService.CUTOFF_CHANGES_LIMIT).isEqualTo(20);
        verify(repository, never()).lockCutoff();
    }

    // Ticket 38 U-B3 (D6): the real transactional proxy refuses the FOR SHARE read outside a transaction.
    @Test
    void cutoffForCancelOutsideATransactionIsRefused() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.register(Transactions.class);
            context.registerBean(StoreSettingsService.class, () -> new StoreSettingsService(repository,
                    context.getBean(PlatformTransactionManager.class), Clock.systemUTC()));
            context.refresh();
            var proxied = context.getBean(StoreSettingsService.class);
            assertThatThrownBy(proxied::cutoffForCancel).isInstanceOf(IllegalTransactionStateException.class);
            verify(repository, never()).cutoffForShare();
        }
    }

    @Configuration(proxyBeanMethods = false)
    @EnableTransactionManagement
    static class Transactions {
        @Bean
        PlatformTransactionManager transactionManager() {
            // MANDATORY is refused before a connection is asked for, so the data source is never used.
            return new DataSourceTransactionManager(mock(DataSource.class));
        }
    }
}
