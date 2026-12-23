package bd.mediwish.report;

import de.siegmar.fastcsv.reader.CsvReader;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 51 U-B1 to U-B4 (implementation plan D6, D8, D9, C3): the report file's layout, values, cell safety and times,
 * read back with FastCSV. Each case names the rule it detects: no column added, renamed or reordered, no second row, the
 * BOM kept, numbers neither guarded nor reformatted, no text cell outside its pattern, the Dhaka whole-second times.
 */
class ReportCsvTest {
    private static final List<String> HEADER = List.of("period", "from", "to", "timezone", "generatedAt", "dataAsOf",
            "ordersPlaced", "originalOrderValue", "collected", "refunded", "netCollections");
    private static final Instant GENERATED = Instant.parse("2026-12-16T04:41:07.999999Z");
    private static final Instant AS_OF = Instant.parse("2026-12-16T04:41:09Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 16);

    private static ReportSummary summary(String period, long orders, String original, String collected, String refunded,
                                         String net) {
        return new ReportSummary(period, TODAY.minusDays(6), TODAY, "Asia/Dhaka", AS_OF, orders, original, collected,
                refunded, net);
    }

    private static ReportSummary summary() {
        return summary("LAST_7_DAYS", 46, "58420.00", "41905.00", "2140.00", "39765.00");
    }

    private static List<List<String>> read(byte[] bytes) throws IOException {
        try (var reader = CsvReader.builder().detectBomHeader(true)
                .ofCsvRecord(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            return reader.stream().map(record -> record.getFields()).toList();
        }
    }

    @Test
    void theFileIsTheBomOneHeaderRowAndOneDataRowOfElevenColumnsWithCrlf() throws IOException {
        var file = ReportCsv.render(summary(), GENERATED);
        byte[] bytes = file.content();

        assertThat(file.fileName()).isEqualTo("medi-wish-report-20261210-20261216.csv");
        assertThat(Arrays.copyOf(bytes, 3)).containsExactly(0xEF, 0xBB, 0xBF);
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        assertThat(text).startsWith(String.join(",", HEADER) + "\r\n").endsWith("\r\n");
        assertThat(text.replace("\r\n", "")).doesNotContain("\n").doesNotContain("\r");
        var records = read(bytes);
        assertThat(records).hasSize(2);
        assertThat(records.getFirst()).containsExactlyElementsOf(HEADER);
        assertThat(records.get(1)).hasSize(11);
        assertThat(records.get(1)).containsExactly("LAST_7_DAYS", "2026-12-10", "2026-12-16", "Asia/Dhaka",
                "2026-12-16T10:41:07+06:00", "2026-12-16T10:41:09+06:00", "46", "58420.00", "41905.00", "2140.00",
                "39765.00");
    }

    @Test
    void numbersAreWrittenAsGivenAndANegativeNetIsNotGuarded() throws IOException {
        var negative = read(ReportCsv.render(summary("TODAY", 0, "0.00", "0.00", "1040.00", "-1040.00"), GENERATED)
                .content()).get(1);
        assertThat(negative.subList(6, 11)).containsExactly("0", "0.00", "0.00", "1040.00", "-1040.00");

        var large = read(ReportCsv.render(summary("CUSTOM", 123456789, "99999999999.00", "99999999999.00", "0.00",
                "99999999999.00"), GENERATED).content()).get(1);
        assertThat(large.subList(6, 11)).containsExactly("123456789", "99999999999.00", "99999999999.00", "0.00",
                "99999999999.00");
    }

    /** The quoting rules of FastCSV hold for the hostile strings of the plan, through the writer {@code render} uses. */
    @Test
    void hostileCellsAreWrittenAsOneQuotedCellEach() throws IOException {
        var hostile = List.of("=HYPERLINK(\"x\")", "+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "＝1", "'x", "a,b", "a\"b",
                "x\r\ny", "line one\nline two");

        var records = read(ReportCsv.writeRecords(List.of(hostile, hostile)));

        assertThat(records).hasSize(2);
        assertThat(records).allSatisfy(record -> assertThat(record).containsExactlyElementsOf(hostile));
        assertThat(ReportCsv.writeRecords(List.of(List.of("a,b", "a\"b", "x\r\ny")))).asString(StandardCharsets.UTF_8)
                .endsWith("\"a,b\",\"a\"\"b\",\"x\r\ny\"\r\n");
    }

    @ParameterizedTest
    @ValueSource(strings = {"=HYPERLINK(\"x\")", "+1", "-1+1", "@SUM(A1)", "\t", "＝1", "TODAY\n", "a,b", "'x", "today", ""})
    void aTextCellOutsideItsPatternFailsTheFileWithoutTheValue(String crafted) {
        for (var bad : List.of(
                new ReportSummary(crafted, TODAY, TODAY, "Asia/Dhaka", AS_OF, 1, "1.00", "1.00", "0.00", "1.00"),
                new ReportSummary("TODAY", TODAY, TODAY, crafted, AS_OF, 1, "1.00", "1.00", "0.00", "1.00"))) {
            var failure = assertThatThrownBy(() -> ReportCsv.render(bad, GENERATED)).isInstanceOf(IllegalStateException.class);
            if (!crafted.isBlank()) failure.hasMessageNotContaining(crafted.strip());
        }
    }

    // U-B3: every number column; the accepted negative net is in the numbers test above.
    @Test
    void aNumberCellOutsideItsPatternFailsTheFileAndNamesItsColumn() {
        for (String bad : List.of("=1+1", "1,040.00", "1040", "1040.0", "01040.00", "-5.00", "+5.00", "999999999999.00",
                "1040.001", "١٠٤٠.00", " 1.00", "1.00\n")) {
            refused("originalOrderValue", bad, summary("TODAY", 1, bad, "1.00", "0.00", "1.00"));
        }
        for (String bad : List.of("=1+1", "-5.00")) {
            refused("collected", bad, summary("TODAY", 1, "1.00", bad, "0.00", "1.00"));
            refused("refunded", bad, summary("TODAY", 1, "1.00", "1.00", bad, "1.00"));
        }
        // Only the net may be negative, and never as minus zero.
        for (String bad : List.of("-0.00", "--1.00", "-1", "+1.00", "=1+1", "1,00", "-999999999999.00")) {
            refused("netCollections", bad, summary("TODAY", 0, "0.00", "0.00", "0.00", bad));
        }
        refused("ordersPlaced", "-1", summary("TODAY", -1, "0.00", "0.00", "0.00", "0.00"));
    }

    private static void refused(String column, String bad, ReportSummary summary) {
        assertThatThrownBy(() -> ReportCsv.render(summary, GENERATED)).as(column + " " + bad)
                .isInstanceOf(IllegalStateException.class).hasMessageContaining(column)
                .hasMessageNotContaining(bad.strip());
    }

    // U-B4
    @Test
    void theTwoTimesAreDistinctDhakaWholeSecondsWhateverTheJvmZone() throws IOException {
        var onTheMinute = new ReportSummary("TODAY", TODAY, TODAY, "Asia/Dhaka", Instant.parse("2026-12-16T04:41:00Z"), 0,
                "0.00", "0.00", "0.00", "0.00");
        var previous = TimeZone.getDefault();
        try {
            for (String zone : new String[]{"UTC", "Pacific/Kiritimati", "America/Los_Angeles"}) {
                TimeZone.setDefault(TimeZone.getTimeZone(zone));
                var row = read(ReportCsv.render(summary(), GENERATED).content()).get(1);
                assertThat(row.get(4)).as("generatedAt in %s", zone).isEqualTo("2026-12-16T10:41:07+06:00");
                assertThat(row.get(5)).as("dataAsOf in %s", zone).isEqualTo("2026-12-16T10:41:09+06:00");
                // A whole minute keeps its seconds.
                var whole = read(ReportCsv.render(onTheMinute, Instant.parse("2026-12-16T04:42:00.5Z")).content()).get(1);
                assertThat(whole.get(4)).as("generatedAt in %s", zone).isEqualTo("2026-12-16T10:42:00+06:00");
                assertThat(whole.get(5)).as("dataAsOf in %s", zone).isEqualTo("2026-12-16T10:41:00+06:00");
            }
        } finally {
            TimeZone.setDefault(previous);
        }
    }
}
