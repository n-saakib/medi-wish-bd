# `MostSoldProperties.java`

`app.most-sold.*` (Ticket 49 D12), defaulted in `application.yaml` and overridable by `APP_MOST_SOLD_*` variables:

- `run-at`: a whole-minute `LocalTime` in Asia/Dhaka (default `03:00`), from which a night's run is due, no later than midnight minus `check-interval`: a run is due only between `run-at` and the Dhaka midnight, so a shorter span could hold no poll and skip the day.
- `check-interval`: the poll delay, a positive `Duration` of at most one hour (default `PT5M`).
- `worker-enabled`: `false` only stops this process's scheduled poll; the integration tests set it so they drive `MostSoldJob.runIfDue` themselves.

The rules run in the compact constructor, so a bad value fails binding and the application start, and `MostSoldPropertiesTest` needs no Spring context. A refusal is an `IllegalArgumentException` with a constant message that names the property and echoes no configured value.
