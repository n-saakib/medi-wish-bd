# `ReportServiceTest.java`

Source: [`src/test/java/bd/mediwish/report/ReportServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/report/ReportServiceTest.java)

Ticket 50 U-B2, written test-first: one `today()` read per parse and none in the summary, exact net and scale-2 money, `asOf` from the database row and unqualified table names in `SUMMARY`. Assumes `ReportService(repository, calendar)` and `ReportRepository.summary(period)` returning `Totals`.
