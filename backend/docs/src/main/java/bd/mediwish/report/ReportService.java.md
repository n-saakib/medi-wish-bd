# `ReportService.java`

The one definition of the report measures. `period(query)` reads today once and parses, so midnight cannot split preset resolution from the date checks. `summary(period)` runs the statement in a read-only transaction, sets two decimals on every amount and computes net collections as collected minus refunded (it may be negative). There is no cache: every read shows the current rows, including a restated past period after a voided collection.
