# `OrderNotificationPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationPerformanceIT.java)

Ticket 26 IT-26-08 (tags `integration`, `performance`, AC7). Counts are Hibernate `Statistics` prepared statements, as in `StaffOrderPerformanceIT`; this relies on all worker and status SQL running through the `EntityManager` (implementation plan E14, E2E plan P8). Every count must be positive, so a bypass fails instead of passing vacuously. Timings are printed as `Ticket 26 IT-26-08…` for information only (Ticket 59 owns load). 5 tests:

- **a** `runOnce` over 1, 2 and 9 deliveries: two cost more than one, and nine equal the linear prediction (no N+1);
- **b** fan-out and claims are capped at `batch-size` per pass (50 → 20 → 0 pending for 60 Orders);
- **c** a status read costs the same for one and two deliveries;
- **d** with a held provider, ten placements each return `201`; before `release()` the first held delivery is still `SENDING` and only one call exists for these Orders, so placement never waits on the provider (p50/p95 latencies printed);
- **f** the fan-out scan costs the same after 200 processed events.
