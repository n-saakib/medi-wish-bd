# `ReportRepository.java`

One native statement (`SUMMARY`) returning Orders placed and their `original_total` by `placed_at`, active COD collections by `collected_at`, Refunds by `refunded_on`, and `now()` as `asOf`, so all figures come from one snapshot. Processing times (`recorded_at`), voided collections and refund requests never count. Table names are unqualified, so a process reads only its own schema. It runs in the service's transaction; a database failure is a `DataAccessException` and then the bounded `500`.
