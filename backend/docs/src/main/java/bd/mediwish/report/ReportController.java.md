# `ReportController.java`

Source: [`src/main/java/bd/mediwish/report/ReportController.java`](../../../../../../../src/main/java/bd/mediwish/report/ReportController.java)

The dated money report for Admin and Moderator (authorized in `SecurityConfiguration`; web applications only). Both routes take the whole query as a `MultiValueMap`, so an unknown or repeated parameter is refused rather than ignored (`400`, also for `columns`, `format` or `include`), then call `ReportService.period` and `ReportService.summary`. The parameters are parsed only after authorization. Neither route writes data or logs.

- `GET /api/staff/reports/summary` returns the JSON `ReportSummary` (Ticket 50).
- `GET /api/staff/reports/summary/export` (Ticket 51) runs the same two calls once, then `ReportCsv.render(summary, ReportCalendar.now())`, and only then writes the response: `text/csv; charset=UTF-8`, `Content-Disposition: attachment; filename="medi-wish-report-YYYYMMDD-YYYYMMDD.csv"`, `Content-Length` (BOM included) and `X-Content-Type-Options: nosniff`; `Cache-Control: no-store` and `X-Request-ID` come from the shared filter. Because nothing is set before the bytes exist, a refused cell or a database failure is always the bounded JSON error. The controller never calls the repository and adds no query.
