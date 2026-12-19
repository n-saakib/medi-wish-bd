package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 50 (e2e plan section 5): the pure parts of {@link ReportTestApi}: the fixture weeks and Dhaka instants, the
 * query builders, the figure arithmetic and the C3 body check, which must accept the plan example and refuse every
 * deviation, since the integration tests rely on it for the shape of every report. Ticket 51 (implementation plan U-B8)
 * adds the CSV oracle: {@code parseCsv} and {@code expectCsv} accept the C3 file and refuse every malformed one. The byte
 * body of the statement counter ({@code Counted<byte[]>}) needs the running stack, so it is exercised by IT-51-01a and
 * IT-51-02a (a counted export), not here.
 */
class ReportTestApiTest {
    private static Map<String, Object> body() {
        var body = new LinkedHashMap<String, Object>();
        body.put("period", "LAST_7_DAYS");
        body.put("from", "2026-12-10");
        body.put("to", "2026-12-16");
        body.put("timezone", "Asia/Dhaka");
        body.put("asOf", "2026-12-16T04:41:07.123456Z");
        body.put("ordersPlaced", 46);
        body.put("originalOrderValue", "58420.00");
        body.put("collected", "41905.00");
        body.put("refunded", "2140.00");
        body.put("netCollections", "39765.00");
        return body;
    }

    private static Map<String, Object> with(String key, Object value) {
        var body = body();
        body.put(key, value);
        return body;
    }

    @Test
    void theWeeksAreSevenDaysApartOnMondaysInThePast() {
        assertThat(ReportTestApi.week(0)).isEqualTo(LocalDate.of(2026, 1, 5));
        for (int k = 0; k < ReportTestApi.WEEKS; k++) {
            assertThat(ReportTestApi.week(k).getDayOfWeek()).isEqualTo(DayOfWeek.MONDAY);
            if (k > 0) assertThat(ReportTestApi.week(k)).isEqualTo(ReportTestApi.week(k - 1).plusDays(7));
        }
        assertThat(ReportTestApi.week(ReportTestApi.WEEKS - 1)).isBefore(LocalDate.of(2026, 12, 10));
        assertThatThrownBy(() -> ReportTestApi.week(-1)).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.week(ReportTestApi.WEEKS)).isInstanceOf(AssertionError.class);
        assertThat(ReportTestApi.FUTURE).isAfter(ReportTestApi.week(ReportTestApi.WEEKS - 1).plusDays(6));
    }

    @Test
    void dhakaInstantsAreSixHoursAheadOfUtc() {
        var monday = LocalDate.of(2026, 1, 12);
        assertThat(ReportTestApi.midnight(monday)).isEqualTo(Instant.parse("2026-01-11T18:00:00Z"));
        assertThat(ReportTestApi.dhaka(monday, 23, 59)).isEqualTo(Instant.parse("2026-01-12T17:59:00Z"));
        assertThat(ReportTestApi.dhaka(monday, 0, 0)).isEqualTo(ReportTestApi.midnight(monday));
        assertThat(ReportTestApi.dhakaDate(Instant.parse("2026-01-11T17:59:59.999999Z"))).isEqualTo(
                LocalDate.of(2026, 1, 11));
        assertThat(ReportTestApi.dhakaDate(Instant.parse("2026-01-11T18:00:00Z"))).isEqualTo(monday);
    }

    @Test
    void theQueryBuildersEncodeValuesAndKeepTheOrder() {
        assertThat(ReportTestApi.period("TODAY")).isEqualTo("?period=TODAY");
        assertThat(ReportTestApi.range(LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 11)))
                .isEqualTo("?from=2026-01-05&to=2026-01-11");
        assertThat(ReportTestApi.query("from", "2026-01-05", "to", "2026-01-11")).isEqualTo("?from=2026-01-05&to=2026-01-11");
        assertThat(ReportTestApi.query("from", " 2026-01-05")).isEqualTo("?from=+2026-01-05");
        assertThat(ReportTestApi.query("from", "+02026-01-05")).isEqualTo("?from=%2B02026-01-05");
        assertThat(ReportTestApi.query("from", "05/01/2026")).isEqualTo("?from=05%2F01%2F2026");
        assertThat(ReportTestApi.query("period", "")).isEqualTo("?period=");
        assertThat(ReportTestApi.query("from", "2026-01-05", "from", "2026-01-06"))
                .isEqualTo("?from=2026-01-05&from=2026-01-06");
        assertThatThrownBy(() -> ReportTestApi.query("from")).isInstanceOf(AssertionError.class);
    }

    @Test
    void figuresAddSubtractAndDeriveTheNetAtScaleTwo() {
        var one = ReportTestApi.Figures.of(1, "1040.00", "0.00", "0.00");
        var two = ReportTestApi.Figures.of(0, "0", "1040", "1040.00");
        assertThat(one.plus(two)).isEqualTo(ReportTestApi.Figures.of(1, "1040.00", "1040.00", "1040.00"));
        assertThat(one.plus(two).minus(two)).isEqualTo(one);
        assertThat(two.net()).isEqualByComparingTo("0.00");
        assertThat(one.net()).isEqualByComparingTo("0.00");
        assertThat(ReportTestApi.Figures.of(0, "0.00", "0.00", "1040.00").net()).isEqualByComparingTo("-1040.00");
        assertThat(ReportTestApi.Figures.none()).isEqualTo(ReportTestApi.Figures.of(0, "0.00", "0.00", "0.00"));
        assertThat(ReportTestApi.Figures.of(2, "5", "5", "5")).as("scale is normalised")
                .isEqualTo(ReportTestApi.Figures.of(2, "5.00", "5.00", "5.00"));
    }

    @Test
    void thePlanExampleIsAccepted() {
        var report = ReportTestApi.expectReport(body());
        assertThat(report.period()).isEqualTo("LAST_7_DAYS");
        assertThat(report.from()).isEqualTo(LocalDate.of(2026, 12, 10));
        assertThat(report.to()).isEqualTo(LocalDate.of(2026, 12, 16));
        assertThat(report.ordersPlaced()).isEqualTo(46);
        assertThat(report.figures()).isEqualTo(ReportTestApi.Figures.of(46, "58420.00", "41905.00", "2140.00"));
        assertThat(report.netCollections()).isEqualByComparingTo("39765.00");
    }

    @Test
    void aNegativeNetAndEveryAsOfFormAreAccepted() {
        var negative = body();
        negative.put("collected", "0.00");
        negative.put("refunded", "1040.00");
        negative.put("netCollections", "-1040.00");
        assertThat(ReportTestApi.expectReport(negative).netCollections()).isEqualByComparingTo("-1040.00");
        for (String asOf : new String[] {"2026-12-16T04:41:07Z", "2026-12-16T04:41:07.123Z",
                "2026-12-16T04:41:07.123456Z", "2026-12-16T04:41:07.123456789Z"}) {
            assertThat(ReportTestApi.expectReport(with("asOf", asOf)).asOf()).isEqualTo(asOf);
        }
        for (String period : new String[] {"TODAY", "LAST_7_DAYS", "LAST_30_DAYS", "CUSTOM"}) {
            assertThat(ReportTestApi.expectReport(with("period", period)).period()).isEqualTo(period);
        }
    }

    @Test
    void sameAsIgnoresOnlyAsOf() {
        var first = ReportTestApi.expectReport(body());
        assertThat(first.sameAs(ReportTestApi.expectReport(with("asOf", "2026-12-16T04:41:08Z")))).isTrue();
        assertThat(first.sameAs(ReportTestApi.expectReport(with("period", "CUSTOM")))).isFalse();
        var more = with("ordersPlaced", 47);
        assertThat(first.sameAs(ReportTestApi.expectReport(more))).isFalse();
    }

    @Test
    void aBodyWithAnyKeyChangeIsRefused() {
        var extra = body();
        extra.put("customerId", "x");
        assertThatThrownBy(() -> ReportTestApi.expectReport(extra)).isInstanceOf(AssertionError.class);
        var missing = body();
        missing.remove("timezone");
        assertThatThrownBy(() -> ReportTestApi.expectReport(missing)).isInstanceOf(AssertionError.class);
        var keys = new ArrayList<>(body().entrySet());
        var swapped = new LinkedHashMap<String, Object>();
        swapped.put(keys.get(1).getKey(), keys.get(1).getValue());
        swapped.put(keys.get(0).getKey(), keys.get(0).getValue());
        keys.subList(2, keys.size()).forEach(entry -> swapped.put(entry.getKey(), entry.getValue()));
        assertThatThrownBy(() -> ReportTestApi.expectReport(swapped)).as("order").isInstanceOf(AssertionError.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"period", "from", "to", "timezone", "asOf", "ordersPlaced", "originalOrderValue",
            "collected", "refunded", "netCollections"})
    void aMistypedValueIsRefused(String key) {
        assertThatThrownBy(() -> ReportTestApi.expectReport(with(key, 7.5))).as(key).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.expectReport(with(key, null))).as(key).isInstanceOf(AssertionError.class);
    }

    @Test
    void everyDeviationOfAValueIsRefused() {
        for (var wrong : new Map[] {Map.of("period", "custom"), Map.of("period", "TODAY2"),
                Map.of("from", "2026-12-17"), Map.of("from", "2026-2-1"), Map.of("to", "2026-12-9"),
                Map.of("timezone", "UTC"), Map.of("timezone", "Asia/Kolkata"),
                Map.of("asOf", "2026-12-16T04:41:07+06:00"), Map.of("asOf", "2026-12-16T04:41:07.1Z"),
                Map.of("asOf", "2026-12-16T04:41:07.12345Z"), Map.of("asOf", "2026-12-16 04:41:07Z"),
                Map.of("ordersPlaced", -1), Map.of("ordersPlaced", "46"), Map.of("ordersPlaced", 46L),
                Map.of("originalOrderValue", "58420"), Map.of("originalOrderValue", "58420.0"),
                Map.of("originalOrderValue", "58,420.00"), Map.of("originalOrderValue", "-1.00"),
                Map.of("collected", "1e3"), Map.of("collected", "-0.01"), Map.of("refunded", "-0.01"),
                Map.of("refunded", "2140.001"), Map.of("netCollections", "39765.01"),
                Map.of("netCollections", "39765")}) {
            @SuppressWarnings("unchecked") Map<String, Object> change = wrong;
            var altered = body();
            altered.putAll(change);
            assertThatThrownBy(() -> ReportTestApi.expectReport(altered)).as(change.toString())
                    .isInstanceOf(AssertionError.class);
        }
    }

    // ---- Ticket 51: the CSV oracle (U-B8) ----

    private static final String HEADER = String.join(",", ReportTestApi.CSV_KEYS);
    private static final String ROW = "LAST_7_DAYS,2026-12-10,2026-12-16,Asia/Dhaka,2026-12-16T10:41:07+06:00,"
            + "2026-12-16T10:41:07+06:00,46,58420.00,41905.00,2140.00,39765.00";

    private static byte[] file(String text) {
        return ("\uFEFF" + text).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] file(String header, String row) {
        return file(header + "\r\n" + row + "\r\n");
    }

    private record Answer<T>(int statusCode, HttpHeaders headers, T body) implements HttpResponse<T> {
        @Override public HttpRequest request() { return null; }
        @Override public Optional<HttpResponse<T>> previousResponse() { return Optional.empty(); }
        @Override public Optional<javax.net.ssl.SSLSession> sslSession() { return Optional.empty(); }
        @Override public URI uri() { return URI.create("http://localhost/"); }
        @Override public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
    }

    private static Map<String, List<String>> headers(byte[] body, String from, String to) {
        var headers = new LinkedHashMap<String, List<String>>();
        headers.put("Content-Type", List.of("text/csv;charset=UTF-8"));
        headers.put("Content-Disposition", List.of("attachment; filename=\"medi-wish-report-" + from + "-" + to + ".csv\""));
        headers.put("Content-Length", List.of(Integer.toString(body.length)));
        headers.put("Cache-Control", List.of("no-store"));
        headers.put("X-Content-Type-Options", List.of("nosniff"));
        headers.put("X-Request-ID", List.of("0d1f8c52-6f43-4f6e-9a77-2f3c5d1b7e10"));
        return headers;
    }

    private static HttpResponse<byte[]> answer(byte[] body, Map<String, List<String>> headers) {
        return new Answer<>(200, HttpHeaders.of(headers, (name, value) -> true), body);
    }

    private static HttpResponse<byte[]> answer(String row) {
        byte[] body = file(HEADER, row);
        return answer(body, headers(body, "20261210", "20261216"));
    }

    @Test
    void aWellFormedFileIsReadAsOneRowKeyedByTheHeader() {
        var row = ReportTestApi.parseCsv(file(HEADER, ROW));
        assertThat(row.keySet()).containsExactlyElementsOf(ReportTestApi.CSV_KEYS);
        assertThat(row).containsEntry("period", "LAST_7_DAYS").containsEntry("netCollections", "39765.00")
                .containsEntry("generatedAt", "2026-12-16T10:41:07+06:00");
    }

    @Test
    void aMalformedFileIsRefused() {
        byte[] noBom = (HEADER + "\r\n" + ROW + "\r\n").getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(noBom)).as("no BOM").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\n" + ROW + "\n"))).as("LF only")
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\r\n" + ROW))).as("no final CRLF")
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER.replace("period", "Period"), ROW)))
                .as("renamed column").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + ",extra", ROW + ",x"))).as("added column")
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER.replace("from,to", "to,from"), ROW)))
                .as("reordered header").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\r\n"))).as("no data row")
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\r\n" + ROW + "\r\n" + ROW + "\r\n")))
                .as("a second data row").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\r\n\r\n" + ROW + "\r\n")))
                .as("a blank line between the records").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER + "\r\n" + ROW + "\r\n\r\n")))
                .as("a blank line after the data row").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(file(HEADER, ROW.substring(0, ROW.lastIndexOf(',')))))
                .as("a short row").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.parseCsv(new byte[] {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF}))
                .as("only a BOM").isInstanceOf(AssertionError.class);
    }

    @Test
    void thePlanExampleFileIsAcceptedWithItsNegativeNetAndNameDates() {
        var file = ReportTestApi.expectCsv(answer(ROW));
        assertThat(file.fileName()).isEqualTo("medi-wish-report-20261210-20261216.csv");
        assertThat(file.report().period()).isEqualTo("LAST_7_DAYS");
        assertThat(file.report().figures()).isEqualTo(ReportTestApi.Figures.of(46, "58420.00", "41905.00", "2140.00"));
        assertThat(file.generatedAt().toInstant()).isEqualTo(Instant.parse("2026-12-16T04:41:07Z"));
        assertThat(file.report().asOf()).as("the summary's asOf is the file's dataAsOf").isEqualTo("2026-12-16T10:41:07+06:00");
        var negative = ReportTestApi.expectCsv(answer(ROW.replace("41905.00,2140.00,39765.00", "0.00,1040.00,-1040.00")));
        assertThat(negative.report().netCollections()).isEqualByComparingTo("-1040.00");
        assertThat(negative.figuresRow()).doesNotContainKeys("generatedAt", "dataAsOf").containsEntry("netCollections",
                "-1040.00");
        var asText = new Answer<>(200, answer(ROW).headers(), new String(file(HEADER, ROW), StandardCharsets.UTF_8));
        assertThat(ReportTestApi.expectCsvText(asText).row()).isEqualTo(file.row());
    }

    @Test
    void everyDeviationOfAnExportedFileIsRefused() {
        for (var wrong : new String[][] {{"LAST_7_DAYS", "last_7_days"}, {"LAST_7_DAYS", "=HYPERLINK"},
                {"2026-12-10", "2026-12-17"}, {"Asia/Dhaka", "UTC"},
                {"2026-12-16T10:41:07+06:00,2026-12-16T10:41:07+06:00", "2026-12-16T10:41:07Z,2026-12-16T10:41:07+06:00"},
                {"2026-12-16T10:41:07+06:00,2026-12-16T10:41:07+06:00",
                        "2026-12-16T10:41:07.5+06:00,2026-12-16T10:41:07+06:00"},
                {"2026-12-16T10:41:07+06:00,2026-12-16T10:41:07+06:00",
                        "2026-12-16T10:41+06:00,2026-12-16T10:41:07+06:00"},
                {",46,", ",046,"}, {",46,", ",-1,"}, {"58420.00", "58420"}, {"58420.00", "58,420.00"},
                {"58420.00", "123456789012.00"}, {"41905.00", "-41905.00"}, {"2140.00", "'2140.00"},
                {"39765.00", "39765.01"}, {"39765.00", "-0.00"}}) {
            assertThatThrownBy(() -> ReportTestApi.expectCsv(answer(ROW.replace(wrong[0], wrong[1]))))
                    .as(wrong[1]).isInstanceOf(AssertionError.class);
        }
    }

    @Test
    void everyDeviationOfTheExportHeadersIsRefused() {
        byte[] body = file(HEADER, ROW);
        for (var change : new String[][] {{"Content-Type", "text/plain"}, {"Content-Type", "application/json"},
                {"Content-Disposition", "inline; filename=\"medi-wish-report-20261210-20261216.csv\""},
                {"Content-Disposition", "attachment; filename=\"medi-wish-report-20261210-20261215.csv\""},
                {"Content-Disposition", "attachment; filename=\"../x.csv\""}, {"Content-Length", "1"},
                {"Cache-Control", "max-age=60"}, {"X-Content-Type-Options", "sniff"}, {"X-Request-ID", "abc"},
                {"Set-Cookie", "a=b"}}) {
            var headers = headers(body, "20261210", "20261216");
            headers.put(change[0], List.of(change[1]));
            assertThatThrownBy(() -> ReportTestApi.expectCsv(answer(body, headers))).as(change[0] + ": " + change[1])
                    .isInstanceOf(AssertionError.class);
        }
        var missing = headers(body, "20261210", "20261216");
        missing.remove("Content-Disposition");
        assertThatThrownBy(() -> ReportTestApi.expectCsv(answer(body, missing))).as("no attachment")
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.expectCsv(new Answer<>(500, answer(ROW).headers(), body)))
                .as("not a 200").isInstanceOf(AssertionError.class);
        byte[] big = file(HEADER, ROW + " ".repeat(1100));
        assertThatThrownBy(() -> ReportTestApi.expectCsv(answer(big, headers(big, "20261210", "20261216"))))
                .as("over 1 KB").isInstanceOf(AssertionError.class);
        for (String type : new String[] {"text/csv; charset=UTF-8", "text/csv;charset=utf-8"}) {
            var headers = headers(body, "20261210", "20261216");
            headers.put("Content-Type", List.of(type));
            assertThat(ReportTestApi.expectCsv(answer(body, headers)).row()).as(type).isNotEmpty();
        }
    }
}
