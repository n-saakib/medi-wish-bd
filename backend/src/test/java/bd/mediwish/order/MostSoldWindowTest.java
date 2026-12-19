package bd.mediwish.order;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 U-B1 (E2E-49-01; implementation plan D3, D6, section 5): the pure date rules of {@code MostSoldWindow}, no
 * Spring and no database. The business date is the Asia/Dhaka date of an instant; a run is due at or after
 * {@code run-at} when the stored date is null or earlier than today (a later stored date skips); the window of a run
 * on date D is {@code [D-30 00:00, D 00:00)} Dhaka, exactly 30 x 24 h with an exclusive end. Every expected instant is
 * written out by hand, not derived from a production formula.
 *
 * <p>Assumption (lives in this file only): static {@code businessDate(Instant)}, {@code due(LocalTime now,
 * LocalTime runAt, LocalDate stored, LocalDate today)} and {@code of(LocalDate)}, the last returning an object with
 * {@code start()} and {@code end()} instants. Written test-first.
 */
@DisplayName("UT-49-01 Most Sold window and due rules")
class MostSoldWindowTest {
    @ParameterizedTest
    @CsvSource({
            "2026-12-12T17:59:59.999Z, 2026-12-12",
            "2026-12-12T18:00:00Z,     2026-12-13",
            "2026-12-12T21:30:00Z,     2026-12-13",
            "2026-12-13T17:59:59.999Z, 2026-12-13",
            "2026-12-31T18:00:00Z,     2027-01-01",
            "2028-02-28T18:00:00Z,     2028-02-29"
    })
    @DisplayName("UT-49-01a the business date turns over at Dhaka midnight, 18:00 UTC")
    void businessDateIsTheDhakaDate(String instant, String date) {
        assertThat(MostSoldWindow.businessDate(Instant.parse(instant))).isEqualTo(LocalDate.parse(date));
    }

    @ParameterizedTest
    @CsvSource({
            // now,    stored,     today,      due
            "02:59,    ,           2026-12-13, false",
            "02:59,    2026-12-12, 2026-12-13, false",
            "03:00,    ,           2026-12-13, true",
            "03:00,    2026-12-12, 2026-12-13, true",
            "03:01,    2026-12-12, 2026-12-13, true",
            "23:59,    2026-12-12, 2026-12-13, true",
            "03:00,    2026-12-13, 2026-12-13, false",
            "23:59,    2026-12-13, 2026-12-13, false",
            "03:00,    2026-12-14, 2026-12-13, false",
            "00:00,    ,           2026-12-13, false"
    })
    @DisplayName("UT-49-01b due before, at and after run-at for a null, earlier, same-day and later stored date")
    void dueRules(String now, String stored, String today, boolean due) {
        LocalDate storedDate = stored == null ? null : LocalDate.parse(stored);
        assertThat(MostSoldWindow.due(LocalTime.parse(now), LocalTime.of(3, 0), storedDate, LocalDate.parse(today)))
                .isEqualTo(due);
    }

    @Test
    @DisplayName("UT-49-01c a run-at of 00:00 is due from the start of the day")
    void midnightRunAtIsDueAtAnyTime() {
        assertThat(MostSoldWindow.due(LocalTime.MIDNIGHT, LocalTime.MIDNIGHT, null, LocalDate.of(2026, 12, 13))).isTrue();
    }

    @ParameterizedTest
    @CsvSource({
            // run date,  window start (UTC),     window end (UTC)
            "2026-12-13,  2026-11-12T18:00:00Z,   2026-12-12T18:00:00Z",
            "2026-12-20,  2026-11-19T18:00:00Z,   2026-12-19T18:00:00Z",
            // year boundary: 2027-01-01 minus 30 days is 2026-12-02
            "2027-01-01,  2026-12-01T18:00:00Z,   2026-12-31T18:00:00Z",
            // month boundary
            "2026-12-01,  2026-10-31T18:00:00Z,   2026-11-30T18:00:00Z",
            // leap day inside the window: 2028-03-01 minus 30 days is 2028-01-31 (February has 29 days)
            "2028-03-01,  2028-01-30T18:00:00Z,   2028-02-29T18:00:00Z",
            // the run day is the leap day itself
            "2028-02-29,  2028-01-29T18:00:00Z,   2028-02-28T18:00:00Z"
    })
    @DisplayName("UT-49-01d of(D) is [D-30 00:00, D 00:00) Dhaka, month, year and leap-day boundaries included")
    void windowOfTheRunDate(String run, String start, String end) {
        var window = MostSoldWindow.of(LocalDate.parse(run));

        assertThat(window.start()).isEqualTo(Instant.parse(start));
        assertThat(window.end()).isEqualTo(Instant.parse(end));
        assertThat(Duration.between(window.start(), window.end())).as("30 x 24 h").isEqualTo(Duration.ofHours(720));
    }

    @Test
    @DisplayName("UT-49-01e the end is exclusive: the run day's first instant is outside, the 30th day's last is inside")
    void theEndIsExclusive() {
        var window = MostSoldWindow.of(LocalDate.of(2026, 12, 13));
        Instant lastInside = Instant.parse("2026-12-12T17:59:59.999Z");
        Instant firstOutside = Instant.parse("2026-12-12T18:00:00Z");

        assertThat(lastInside).isBefore(window.end());
        assertThat(firstOutside).isEqualTo(window.end());
        assertThat(Instant.parse("2026-11-12T17:59:59.999Z")).isBefore(window.start());
        assertThat(Instant.parse("2026-11-12T18:00:00Z")).isEqualTo(window.start());
    }
}
