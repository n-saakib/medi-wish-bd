package bd.mediwish.report;

import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;

/** The report date source: today in Asia/Dhaka from the injected Clock, whatever the JVM zone. */
@Component
public class ReportCalendar {
    static final ZoneId ZONE = ZoneId.of("Asia/Dhaka");

    private final Clock clock;

    public ReportCalendar(Clock clock) {
        this.clock = clock;
    }

    public LocalDate today() {
        return LocalDate.now(clock.withZone(ZONE));
    }
}
