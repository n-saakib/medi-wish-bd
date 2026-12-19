package bd.mediwish.report;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;

/** The dated money report and its CSV file for Admin and Moderator (authorized in {@code SecurityConfiguration}). */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class ReportController {
    private final ReportService reports;
    private final ReportCalendar calendar;

    ReportController(ReportService reports, ReportCalendar calendar) {
        this.reports = reports;
        this.calendar = calendar;
    }

    /** The whole query, so an unknown or repeated parameter is refused instead of ignored. */
    @GetMapping("/api/staff/reports/summary")
    ReportSummary summary(@RequestParam MultiValueMap<String, String> query) {
        return reports.summary(reports.period(query));
    }

    /**
     * The same totals as {@link #summary} as a file. The file is built before anything is written to the response, so a
     * failure is always the JSON error and never a truncated download.
     */
    @GetMapping("/api/staff/reports/summary/export")
    void export(@RequestParam MultiValueMap<String, String> query, HttpServletResponse response) throws IOException {
        ReportSummary summary = reports.summary(reports.period(query));
        ReportCsv.File file = ReportCsv.render(summary, calendar.now());
        response.setContentType("text/csv; charset=UTF-8");
        response.setContentLength(file.content().length);
        response.setHeader("Content-Disposition", "attachment; filename=\"" + file.fileName() + "\"");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.getOutputStream().write(file.content());
    }
}
