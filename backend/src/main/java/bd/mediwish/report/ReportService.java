package bd.mediwish.report;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.MultiValueMap;

import java.math.BigDecimal;

/** The one definition of the report measures, for the route and later report consumers. */
@Service
class ReportService {
    private final ReportRepository reports;
    private final ReportCalendar calendar;

    ReportService(ReportRepository reports, ReportCalendar calendar) {
        this.reports = reports;
        this.calendar = calendar;
    }

    /** Reads today once, so midnight cannot split preset resolution from the date checks. */
    ReportPeriod period(MultiValueMap<String, String> query) {
        return ReportPeriod.parse(query, calendar.today());
    }

    @Transactional(readOnly = true)
    ReportSummary summary(ReportPeriod period) {
        var totals = reports.summary(period);
        return new ReportSummary(period.name(), period.from(), period.to(), ReportCalendar.ZONE.getId(), totals.asOf(),
                totals.ordersPlaced(), money(totals.originalValue()), money(totals.collected()),
                money(totals.refunded()), money(totals.collected().subtract(totals.refunded())));
    }

    private static String money(BigDecimal amount) {
        return amount.setScale(2).toPlainString();
    }
}
