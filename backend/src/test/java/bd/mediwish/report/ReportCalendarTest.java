package bd.mediwish.report;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 U-B1 (implementation plan D17): the report date is the Asia/Dhaka date of the injected clock, whatever the
 * zone of that clock or of the JVM. Written test-first.
 */
class ReportCalendarTest {
    @ParameterizedTest
    @CsvSource({
            "2026-12-15T17:59:59.999999Z, 2026-12-15",
            "2026-12-15T17:59:59Z,        2026-12-15",
            "2026-12-15T18:00:00Z,        2026-12-16",
            "2026-12-31T17:59:59Z,        2026-12-31",
            "2026-12-31T18:00:00Z,        2027-01-01",
            "2028-02-28T18:00:00Z,        2028-02-29"
    })
    void todayUsesDhakaMidnightWhateverTheClockAndJvmZones(String instant, String expected) {
        var previous = TimeZone.getDefault();
        try {
            for (String jvmZone : new String[]{"UTC", "Pacific/Kiritimati", "America/Los_Angeles"}) {
                TimeZone.setDefault(TimeZone.getTimeZone(jvmZone));
                for (String clockZone : new String[]{"UTC", "Pacific/Kiritimati"}) {
                    var calendar = new ReportCalendar(Clock.fixed(Instant.parse(instant), ZoneId.of(clockZone)));
                    assertThat(calendar.today()).as("JVM %s, clock %s", jvmZone, clockZone)
                            .isEqualTo(LocalDate.parse(expected));
                }
            }
        } finally {
            TimeZone.setDefault(previous);
        }
    }

    /** Ticket 51 U-B6: the generation time is the injected clock's instant, not the system clock. */
    @Test
    void nowIsTheInstantOfTheInjectedClock() {
        var instant = Instant.parse("2026-12-16T04:41:07.123456Z");

        assertThat(new ReportCalendar(Clock.fixed(instant, ZoneId.of("Pacific/Kiritimati"))).now()).isEqualTo(instant);
    }
}
