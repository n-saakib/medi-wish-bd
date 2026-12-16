package bd.mediwish.report;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The dated money report for Admin and Moderator (authorized in {@code SecurityConfiguration}). */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class ReportController {
    private final ReportService reports;

    ReportController(ReportService reports) {
        this.reports = reports;
    }

    /** The whole query, so an unknown or repeated parameter is refused instead of ignored. */
    @GetMapping("/api/staff/reports/summary")
    ReportSummary summary(@RequestParam MultiValueMap<String, String> query) {
        return reports.summary(reports.period(query));
    }
}
