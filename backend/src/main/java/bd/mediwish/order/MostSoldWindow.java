package bd.mediwish.order;

import bd.mediwish.catalog.DiscountCalendar;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

/**
 * Ticket 49 D3, D6: the date rules of the nightly Most Sold run, pure and without Spring. A run for the Asia/Dhaka
 * business date D counts Orders placed in {@code [D-30 00:00, D 00:00)} Dhaka: the 30 full days before the run day, the
 * run day excluded. The instants are Dhaka midnights, so the window is exactly 30 x 24 h (Dhaka has no daylight saving).
 */
record MostSoldWindow(Instant start, Instant end) {
    static final int DAYS = 30;

    /** The Asia/Dhaka date of {@code instant}. */
    static LocalDate businessDate(Instant instant) {
        return instant.atZone(DiscountCalendar.ZONE).toLocalDate();
    }

    /**
     * A run is due at or after {@code runAt} when nothing is stored yet or the stored date is earlier than today. A
     * stored date of today (done) or later (the clock moved back) is not due.
     */
    static boolean due(LocalTime now, LocalTime runAt, LocalDate stored, LocalDate today) {
        return !now.isBefore(runAt) && (stored == null || stored.isBefore(today));
    }

    /** The window of the run for business date {@code runDate}; a late run or a retry on the same day gets the same one. */
    static MostSoldWindow of(LocalDate runDate) {
        return new MostSoldWindow(runDate.minusDays(DAYS).atStartOfDay(DiscountCalendar.ZONE).toInstant(),
                runDate.atStartOfDay(DiscountCalendar.ZONE).toInstant());
    }
}
