package bd.mediwish.report;

import java.time.Instant;
import java.time.LocalDate;

/** Aggregates only: no identifier or per-Order row. Money is a plain decimal string with two fraction digits. */
record ReportSummary(String period, LocalDate from, LocalDate to, String timezone, Instant asOf, long ordersPlaced,
                     String originalOrderValue, String collected, String refunded, String netCollections) {}
