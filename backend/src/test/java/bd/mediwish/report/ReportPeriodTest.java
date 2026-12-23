package bd.mediwish.report;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.time.Instant;
import java.time.LocalDate;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 50 U-B1 (implementation plan D2, D3, C2, section 5.2): the pure period rules over an explicit {@code today}.
 * Presets, the Asia/Dhaka day bounds, every refusal and the accepted edges. Written test-first; {@link #parse} and the
 * accessors used here are the API the tests assume.
 */
class ReportPeriodTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 16);

    private static MultiValueMap<String, String> map(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }

    private static ReportPeriod parse(LocalDate today, String... pairs) {
        return ReportPeriod.parse(map(pairs), today);
    }

    @ParameterizedTest
    @CsvSource({
            "TODAY,        2026-12-16, 2026-12-15T18:00:00Z",
            "LAST_7_DAYS,  2026-12-10, 2026-12-09T18:00:00Z",
            "LAST_30_DAYS, 2026-11-17, 2026-11-16T18:00:00Z"
    })
    void presetsEndToday(String preset, String from, String start) {
        var period = parse(TODAY, "period", preset);
        assertThat(period.name()).isEqualTo(preset);
        assertThat(period.from()).isEqualTo(LocalDate.parse(from));
        assertThat(period.to()).isEqualTo(TODAY);
        assertThat(period.start()).isEqualTo(Instant.parse(start));
        assertThat(period.end()).isEqualTo(Instant.parse("2026-12-16T18:00:00Z"));
    }

    // One day, over a new year, a leap day, and the longest range: 366 days (367 are refused below).
    @ParameterizedTest
    @CsvSource({
            // today,     from,       to,         start (inclusive),     end (exclusive)
            "2026-12-16, 2026-12-16, 2026-12-16, 2026-12-15T18:00:00Z, 2026-12-16T18:00:00Z",
            "2027-01-01, 2026-12-31, 2027-01-01, 2026-12-30T18:00:00Z, 2027-01-01T18:00:00Z",
            "2028-03-01, 2028-02-29, 2028-02-29, 2028-02-28T18:00:00Z, 2028-02-29T18:00:00Z",
            "2026-12-16, 2025-12-16, 2026-12-16, 2025-12-15T18:00:00Z, 2026-12-16T18:00:00Z"
    })
    void acceptedRangesKeepTheirDatesAndBounds(LocalDate today, LocalDate from, LocalDate to, Instant start, Instant end) {
        var period = parse(today, "from", from.toString(), "to", to.toString());
        assertThat(period.name()).isEqualTo("CUSTOM");
        assertThat(period.from()).isEqualTo(from);
        assertThat(period.to()).isEqualTo(to);
        assertThat(period.start()).isEqualTo(start);
        assertThat(period.end()).isEqualTo(end);
    }

    static Stream<MultiValueMap<String, String>> refused() {
        String today = "2026-12-16";
        String yesterday = "2026-12-15";
        return Stream.of(
                map(),
                map("period", "TODAY", "x", "1"),
                map("PERIOD", "TODAY"),
                map("period", "TODAY", "period", "TODAY"),
                map("from", yesterday, "from", yesterday, "to", today),
                map("from", yesterday, "to", today, "to", today),
                map("period", ""),
                map("from", "", "to", today),
                map("from", yesterday, "to", ""),
                map("from", yesterday),
                map("to", today),
                map("period", "TODAY", "from", yesterday, "to", today),
                map("period", "TODAY", "from", yesterday),
                map("period", "TODAY", "to", today),
                map("period", "today"),
                map("period", " TODAY"),
                map("period", "CUSTOM"),
                map("period", "LAST_90_DAYS"),
                map("from", "2026-02-30", "to", today),
                map("from", "2026-1-5", "to", today),
                map("from", "+02026-01-05", "to", today),
                map("from", " 2026-01-05", "to", today),
                map("from", "2026-01-05T00:00", "to", today),
                map("from", "20260105", "to", today),
                map("from", today, "to", yesterday),
                map("from", today, "to", "2026-12-17"),
                map("from", "2025-12-15", "to", today));
    }

    @ParameterizedTest
    @MethodSource("refused")
    void refusesEveryOtherShape(MultiValueMap<String, String> query) {
        assertThatThrownBy(() -> ReportPeriod.parse(query, TODAY)).isInstanceOf(InvalidRequestException.class);
    }
}
