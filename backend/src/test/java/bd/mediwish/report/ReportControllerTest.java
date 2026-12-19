package bd.mediwish.report;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 50 U-B4 (implementation plan C1 to C4): the controller and serialization over a mocked service whose parsing is
 * the real {@link ReportPeriod}. The exact key order and money strings, the {@code asOf} forms, the response headers, and
 * {@code 400} for every bad parameter shape before the summary is read. Written test-first; the {@code ReportSummary}
 * component order and the {@code ReportController(ReportService, ReportCalendar)} constructor are assumptions of this test (Ticket 51 adds the export cases).
 */
class ReportControllerTest {
    private static final String ROUTE = "/api/staff/reports/summary";
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 16);
    private static final Instant GENERATED = Instant.parse("2026-12-16T04:41:09.250Z");

    private final ReportService service = mock(ReportService.class);
    private final ReportCalendar calendar = mock(ReportCalendar.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new ReportController(service, calendar));

    private static ReportSummary summary(Instant asOf, String net) {
        return new ReportSummary("LAST_7_DAYS", TODAY.minusDays(6), TODAY, "Asia/Dhaka", asOf, 46, "58420.00", "0.00",
                "1040.00", net);
    }

    /** The mocked {@code period} applies the real rules to the query the controller passes on. */
    private void realParsing() {
        when(service.period(any())).thenAnswer(call -> {
            MultiValueMap<String, String> query = call.getArgument(0);
            return ReportPeriod.parse(query, TODAY);
        });
    }

    @ParameterizedTest
    @CsvSource({
            "2026-12-16T04:41:07Z",
            "2026-12-16T04:41:07.123Z",
            "2026-12-16T04:41:07.123456Z"
    })
    void serializesTheExactKeysInOrderWithMoneyStringsAndTheInstant(String asOf) throws Exception {
        realParsing();
        when(service.summary(any())).thenReturn(summary(Instant.parse(asOf), "-1040.00"));

        var response = mvc.perform(get(ROUTE + "?period=LAST_7_DAYS")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(header().doesNotExist("Set-Cookie")).andReturn().getResponse();

        var mapper = JsonMapper.builder().build();
        var body = mapper.readTree(response.getContentAsString());
        assertThat(new ArrayList<>(body.propertyNames())).containsExactly("period", "from", "to", "timezone", "asOf",
                "ordersPlaced", "originalOrderValue", "collected", "refunded", "netCollections");
        assertThat(body).isEqualTo(mapper.readTree("""
                {"period":"LAST_7_DAYS","from":"2026-12-10","to":"2026-12-16","timezone":"Asia/Dhaka","asOf":"%s",
                 "ordersPlaced":46,"originalOrderValue":"58420.00","collected":"0.00","refunded":"1040.00",
                 "netCollections":"-1040.00"}
                """.formatted(asOf)));
    }

    @Test
    void passesTheWholeQueryToTheService() throws Exception {
        realParsing();
        when(service.summary(any())).thenReturn(summary(Instant.parse("2026-12-16T04:41:07Z"), "0.00"));

        mvc.perform(get(ROUTE + "?from=2026-12-01&to=2026-12-10")).andExpect(status().isOk())
                .andExpect(jsonPath("$.netCollections").value("0.00"));

        var query = new LinkedMultiValueMap<String, String>();
        query.add("from", "2026-12-01");
        query.add("to", "2026-12-10");
        verify(service).period(query);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "",
            "?",
            "?period=today",
            "?period=",
            "?period=TODAY&period=TODAY",
            "?period=TODAY&extra=1",
            "?period=TODAY&from=2026-12-01&to=2026-12-10",
            "?from=2026-12-01",
            "?to=2026-12-10",
            "?from=2026-12-01&from=2026-12-02&to=2026-12-10",
            "?from=2026-02-30&to=2026-12-10",
            "?from=2026-12-10&to=2026-12-01",
            "?from=2026-12-16&to=2026-12-17"
    })
    void refusesBadParametersBeforeAnySummaryIsRead(String query) throws Exception {
        realParsing();

        mvc.perform(get(ROUTE + query)).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        verify(service, never()).summary(any());
    }

    /**
     * Ticket 51 U-B5 (implementation plan D5, D6, D11): the export holds the stubbed summary's figures, takes
     * {@code generatedAt} from the calendar and {@code dataAsOf} from the summary, and sets the file headers.
     */
    @Test
    void exportsTheSummaryAsAFileWithItsHeaders() throws Exception {
        realParsing();
        when(calendar.now()).thenReturn(GENERATED);
        when(service.summary(any())).thenReturn(summary(Instant.parse("2026-12-16T04:41:07.900Z"), "-1040.00"));

        var response = mvc.perform(get(ROUTE + "/export?period=LAST_7_DAYS")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Disposition",
                        "attachment; filename=\"medi-wish-report-20261210-20261216.csv\""))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().exists("X-Request-ID")).andReturn().getResponse();

        assertThat(response.getContentType()).matches("(?i)text/csv; ?charset=UTF-8");
        byte[] bytes = response.getContentAsByteArray();
        assertThat(response.getHeader("Content-Length")).isEqualTo(String.valueOf(bytes.length));
        var lines = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8).split("\r\n");
        assertThat(lines).containsExactly(
                "period,from,to,timezone,generatedAt,dataAsOf,ordersPlaced,originalOrderValue,collected,refunded,"
                        + "netCollections",
                "LAST_7_DAYS,2026-12-10,2026-12-16,Asia/Dhaka,2026-12-16T10:41:09+06:00,2026-12-16T10:41:07+06:00,46,"
                        + "58420.00,0.00,1040.00,-1040.00");
    }

    @Test
    void anUnsupportedColumnIsRefusedBeforeTheSummaryIsRead() throws Exception {
        realParsing();

        mvc.perform(get(ROUTE + "/export?period=TODAY&columns=customerName")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(header().doesNotExist("Content-Disposition"));

        verify(service, never()).summary(any());
        verify(calendar, never()).now();
    }

    /** The writer refuses a crafted summary: nothing is set or written, so the error path can answer in JSON. */
    @Test
    void aSummaryTheWriterRefusesLeavesTheResponseUntouched() {
        realParsing();
        when(calendar.now()).thenReturn(GENERATED);
        when(service.summary(any())).thenReturn(new ReportSummary("=HYPERLINK(\"x\")", TODAY, TODAY, "Asia/Dhaka",
                Instant.parse("2026-12-16T04:41:07Z"), 1, "1.00", "1.00", "0.00", "1.00"));
        var response = new MockHttpServletResponse();
        var query = new LinkedMultiValueMap<String, String>();
        query.add("period", "TODAY");

        assertThatThrownBy(() -> new ReportController(service, calendar).export(query, response))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("HYPERLINK");

        assertThat(response.getContentType()).isNull();
        assertThat(response.getHeader("Content-Disposition")).isNull();
        assertThat(response.getContentAsByteArray()).isEmpty();
        assertThat(response.isCommitted()).isFalse();
    }
}
