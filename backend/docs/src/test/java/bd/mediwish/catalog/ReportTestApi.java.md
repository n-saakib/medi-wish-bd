# `ReportTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportTestApi.java)

Shared helper of the Ticket 50 ITs. `stack(api)` builds the order, delivery, collection, refund and cancellation helper chain on one started application. It reads the route and checks the exact C3 body (`expectReport`), states expected `Figures`, and compares them with an SQL oracle that uses Dhaka calendar dates (`figures`). Fixtures create Orders, collections and Refunds through the real routes, then move their event times by SQL (`shiftOrderTo`, `moveDeliveredTo`, `processedAt`); `bulkOrders` clones one Order for volume cases (repeatable: each clone has its own Tracking Number) and `seedVolume` seeds the K16 volume with collections and Refunds. `tableHashes` proves reads write nothing; `statements` counts prepared statements. Fixture weeks are past Mondays from 2026-01-05 (`week(0..48)`, all wholly past), and the report date is pinned to 2030-01-01 unless a case sets it.

## Ticket 49 volume with lines

`bulkSales(count, from)` clones the oldest Order (which the caller made Delivered and collected) `count` times in one SQL statement, each clone with a copy of its lines and a collection of its original total at its placement, one second apart from `from`; `bulkOrders` and `seedVolume` still clone Orders only, so Ticket 50's counts are unchanged. Used by `MostSoldPerformanceIT` for 1,000 and 50,000 Order lines.
