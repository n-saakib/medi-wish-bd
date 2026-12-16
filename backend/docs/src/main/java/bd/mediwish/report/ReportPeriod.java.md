# `ReportPeriod.java`

The accepted period: its name (`TODAY`, `LAST_7_DAYS`, `LAST_30_DAYS` or `CUSTOM`) and inclusive Dhaka dates. `parse(query, today)` accepts `period` alone or `from` and `to` together (`YYYY-MM-DD`, real dates, `from <= to <= today`, at most 366 days); an unknown, repeated or empty value is `InvalidRequestException` (`400 INVALID_REQUEST`). `start()` and `end()` are the half-open instant bounds: the first instant of `from` and of the day after `to` in Dhaka.
