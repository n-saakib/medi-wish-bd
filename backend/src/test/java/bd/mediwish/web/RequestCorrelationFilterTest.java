package bd.mediwish.web;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.ServletException;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.MDC;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequestCorrelationFilterTest {
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void defersLogUntilErrorDispatchAndReusesRequestId(CapturedOutput output) throws Exception {
        var filter = new RequestCorrelationFilter();
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();

        assertThatThrownBy(() -> filter.doFilter(request, response,
                (req, res) -> { throw new ServletException("synthetic failure"); }))
                .isInstanceOf(ServletException.class);

        String requestId = response.getHeader("X-Request-ID");
        assertThat(requestId).isNotBlank();
        assertThat(output.getAll()).doesNotContain("HTTP response status=");
        assertThat(MDC.get("requestId")).isNull();

        request.setDispatcherType(DispatcherType.ERROR);
        request.setAttribute(RequestDispatcher.ERROR_STATUS_CODE, 500);
        response.setStatus(500);
        filter.doFilter(request, response, (req, res) ->
                assertThat(MDC.get("requestId")).isEqualTo(requestId));

        assertThat(request.getAttribute("requestId")).isEqualTo(requestId);
        assertThat(response.getHeader("X-Request-ID")).isEqualTo(requestId);
        assertThat(output.getAll())
                .containsOnlyOnce("HTTP response status=500")
                .doesNotContain("HTTP response status=200");
        assertThat(MDC.get("requestId")).isNull();
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void nestedErrorDispatchLogsOneFinalStatus(CapturedOutput output) throws Exception {
        var filter = new RequestCorrelationFilter();
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();

        filter.doFilter(request, response, (req, res) -> {
            String requestId = response.getHeader("X-Request-ID");
            request.setDispatcherType(DispatcherType.ERROR);
            request.setAttribute(RequestDispatcher.ERROR_STATUS_CODE, 500);
            response.setStatus(500);

            filter.doFilter(request, response, (errorRequest, errorResponse) -> {
                assertThat(MDC.get("requestId")).isEqualTo(requestId);
            });
        });

        assertThat(output.getAll())
                .containsOnlyOnce("HTTP response status=500")
                .doesNotContain("HTTP response status=200");
    }

    @Test
    void everyRequestGetsAFreshIdWhateverTheCallerSentAndTheContextIsCleared() throws Exception {
        // Each row is the X-Request-ID header values the caller sent.
        String[][] rows = {{}, {"checkout-123_OK"}, {""}, {"x".repeat(65)}, {"unsafe\r\nheader"}, {"বাংলা"},
                {"duplicate", "another"}};
        for (String[] sent : rows) {
            String row = Arrays.toString(sent);
            var request = new MockHttpServletRequest();
            for (String value : sent) request.addHeader("X-Request-ID", value);
            var response = new MockHttpServletResponse();

            new RequestCorrelationFilter().doFilter(request, response, (req, res) ->
                    assertThat(MDC.get("requestId")).as(row)
                            .isEqualTo(req.getAttribute("requestId")).isEqualTo(response.getHeader("X-Request-ID")));

            String id = response.getHeader("X-Request-ID");
            assertThat(id).as(row).matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
            for (String value : sent) assertThat(id).as(row).isNotEqualTo(value);
            assertThat(request.getAttribute("requestId")).as(row).isEqualTo(id);
            assertThat(MDC.get("requestId")).as(row).isNull();
        }
    }
}
