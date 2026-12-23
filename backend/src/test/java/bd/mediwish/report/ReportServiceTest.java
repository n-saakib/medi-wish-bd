package bd.mediwish.report;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 50 U-B2 (implementation plan D1, D2, D5, D6, D17, K10): the service over a stubbed repository and calendar.
 * One {@code today()} read per parse and none in the summary; the net and the scale of every amount; {@code asOf} from
 * the database row; the period echo; and unqualified table names in the statement. Written test-first. The constructor
 * order, {@code ReportRepository.summary(ReportPeriod)} and its {@code Totals} row are assumptions of these tests and
 * live only in {@link #service} and {@link #stub}.
 */
class ReportServiceTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 16);
    private static final Instant AS_OF = Instant.parse("2001-02-03T04:05:06.123456Z");

    private final ReportRepository repository = mock(ReportRepository.class);
    private final ReportCalendar calendar = mock(ReportCalendar.class);

    private ReportService service() {
        return new ReportService(repository, calendar);
    }

    private void stub(long orders, String original, String collected, String refunded) {
        when(repository.summary(any())).thenReturn(new ReportRepository.Totals(orders, new BigDecimal(original),
                new BigDecimal(collected), new BigDecimal(refunded), AS_OF));
    }

    private static MultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }

    @Test
    void periodReadsTodayOnceSoResolutionAndChecksCannotSplit() {
        // A second read would see the next day: the future check and the preset must use the same date.
        when(calendar.today()).thenReturn(TODAY, TODAY.plusDays(1));
        var period = service().period(query("period", "LAST_7_DAYS"));
        assertThat(period.to()).isEqualTo(TODAY);
        assertThat(period.from()).isEqualTo(TODAY.minusDays(6));
        verify(calendar, times(1)).today();
        verifyNoInteractions(repository);
    }

    @Test
    void summaryNeverReadsTheCalendarAndEchoesThePeriodAndTheRowsInstant() {
        var period = ReportPeriod.parse(query("from", "2026-12-01", "to", "2026-12-10"), TODAY);
        stub(46, "58420.00", "41905.00", "2140.00");

        var summary = service().summary(period);

        verifyNoInteractions(calendar);
        verify(repository, times(1)).summary(period);
        assertThat(summary.period()).isEqualTo("CUSTOM");
        assertThat(summary.from()).isEqualTo(LocalDate.of(2026, 12, 1));
        assertThat(summary.to()).isEqualTo(LocalDate.of(2026, 12, 10));
        assertThat(summary.timezone()).isEqualTo("Asia/Dhaka");
        assertThat(summary.asOf()).as("the database time, not a clock").isEqualTo(AS_OF);
        assertThat(String.valueOf(summary.ordersPlaced())).isEqualTo("46");
        assertThat(String.valueOf(summary.originalOrderValue())).isEqualTo("58420.00");
        assertThat(String.valueOf(summary.collected())).isEqualTo("41905.00");
        assertThat(String.valueOf(summary.refunded())).isEqualTo("2140.00");
        assertThat(String.valueOf(summary.netCollections())).isEqualTo("39765.00");
    }

    @ParameterizedTest
    @CsvSource({
            // collected,     refunded,  collected shown, refunded shown, net
            "0,              1040.00,   0.00,            1040.00,        -1040.00",
            "0,              0,         0.00,            0.00,           0.00",
            "1040,           1040.00,   1040.00,         1040.00,        0.00",
            "1040.5,         0,         1040.50,         0.00,           1040.50",
            "99999999999.99, 0.01,      99999999999.99,  0.01,           99999999999.98",
            "0.10,           0.30,      0.10,            0.30,           -0.20"
    })
    void netIsExactAndEveryAmountHasScaleTwo(String collected, String refunded, String collectedShown,
                                             String refundedShown, String net) {
        var period = ReportPeriod.parse(query("period", "TODAY"), TODAY);
        stub(0, "0", collected, refunded);

        var summary = service().summary(period);

        assertThat(summary.period()).isEqualTo("TODAY");
        assertThat(String.valueOf(summary.originalOrderValue())).isEqualTo("0.00");
        assertThat(String.valueOf(summary.collected())).isEqualTo(collectedShown);
        assertThat(String.valueOf(summary.refunded())).isEqualTo(refundedShown);
        assertThat(String.valueOf(summary.netCollections())).isEqualTo(net);
    }

    @Test
    void theStatementNamesNoSchema() {
        // Unqualified names resolve in the connection's own schema, so a process reads only its own environment (K10).
        String statement = ReportRepository.SUMMARY;
        assertThat(statement).containsPattern("(?i)\\bFROM\\s+orders\\b").containsPattern("(?i)\\bFROM\\s+cod_collections\\b")
                .containsPattern("(?i)\\bFROM\\s+refunds\\b");
        assertThat(statement).doesNotContainPattern("(?i)\\b(FROM|JOIN)\\s+\"?[a-z_][a-z0-9_]*\"?\\s*\\.");
    }
}
