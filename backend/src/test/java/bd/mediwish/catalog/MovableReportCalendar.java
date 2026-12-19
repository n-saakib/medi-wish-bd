package bd.mediwish.catalog;

import bd.mediwish.report.ReportCalendar;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Ticket 50 D17: the test-only report date source. An explicit launch source beside {@code MovableDiscountCalendar}:
 * never component-scanned, and it never replaces the authentication Clock (which also drives token expiry). The bean is
 * {@code @Primary} under its own name; {@code today()} is the pinned date, or the real Dhaka date until one is set.
 * A restart recreates the bean, so {@code ReportTestApi} sets the date again.
 */
final class MovableReportCalendar {
    @Bean("controlledReportCalendar")
    @Primary
    Calendar movableReportCalendar(Clock clock) {
        return new Calendar(clock);
    }

    static final class Calendar extends ReportCalendar {
        private final AtomicReference<LocalDate> date = new AtomicReference<>();

        Calendar(Clock clock) { super(clock); }

        /** Pins today's Dhaka date; null returns to the real Dhaka date. */
        void set(LocalDate today) { date.set(today); }

        @Override
        public LocalDate today() {
            LocalDate fixed = date.get();
            return fixed == null ? super.today() : fixed;
        }
    }
}
