# `ReportSummary.java`

The response body, in contract order: `period`, `from`, `to`, `timezone` (`Asia/Dhaka`), `asOf` (the read transaction's database time), `ordersPlaced`, `originalOrderValue`, `collected`, `refunded`, `netCollections`. Money is a plain decimal string with two fraction digits. Aggregates only; no identifier, contact or per-Order row.
