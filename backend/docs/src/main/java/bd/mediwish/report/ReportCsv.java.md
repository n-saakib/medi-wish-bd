# `ReportCsv.java`

Source: [`src/main/java/bd/mediwish/report/ReportCsv.java`](../../../../../../../src/main/java/bd/mediwish/report/ReportCsv.java)

## Purpose

Builds the Ticket 51 report file in memory, apart from how it is delivered: `render(ReportSummary, Instant generatedAt)` returns `File(fileName, content)`. A later stored or pre-signed delivery can keep the same bytes; the controller only writes headers and bytes.

## Behavior

- The content is the UTF-8 byte-order mark (EF BB BF), one header row and one data row of 11 columns, commas and CRLF, written by FastCSV (already pinned, no new dependency) with RFC 4180 quoting. Header and order: `period, from, to, timezone, generatedAt, dataAsOf, ordersPlaced, originalOrderValue, collected, refunded, netCollections`. There is no column selection; the header never varies.
- `generatedAt` is the instant the file is made (`ReportCalendar.now()`); `dataAsOf` is the summary's `asOf`, the database time of the read. Both are Asia/Dhaka offset date-times floored to whole seconds (`2026-12-16T10:41:07+06:00`) through one formatter (`uuuu-MM-dd'T'HH:mm:ssxxx` on `ReportCalendar.ZONE`), never `toString()`, which drops `:ss` at zero seconds.
- Money and counts are written exactly as the summary holds them; they are not prefixed, grouped or reformatted, so a spreadsheet reads them as numbers (a negative Net as `-1040.00`).
- **Cell safety.** No cell carries user-entered text. Every cell must match its own fixed pattern before anything is written (preset or `CUSTOM`; `YYYY-MM-DD`; `Asia/Dhaka`; the `+06:00` time; a non-negative integer; money with two fraction digits and at most 11 integer digits, and only `netCollections` may start with `-`, never as `-0.00`). A cell that does not match throws `IllegalStateException` naming the column and never the value; the controller has written nothing yet, so the answer is the JSON `500`, not a truncated or formula-bearing file. A future free-text column must declare its own pattern or move the catalog formula guard to `web` first.
- **Clock skew.** `generatedAt` comes from the application clock and `dataAsOf` from the database `now()`, so with skew between the two hosts `generatedAt` can be earlier than `dataAsOf`; the file does not correct for it.
- **Money range.** The money pattern caps at 11 integer digits (up to 99,999,999,999.99), while the summary itself has no such cap; the difference is unreachable at store scale, and a larger value would fail the cell check (a JSON `500`) rather than be written.
- `writeRecords` is the package-private BOM + FastCSV writer `render` uses; the unit tests rerun the hostile strings through it.
- The file name is `medi-wish-report-YYYYMMDD-YYYYMMDD.csv` from the resolved `from` and `to`.

## Verification

`ReportCsvTest` (layout, values, quoting, per-cell patterns, times, name), `ReportIT` and `ReportExportIT`.
