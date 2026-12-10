# `NotificationFailurePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java)

Ticket 52 IT-52-07 (tags `integration`, `performance`; AC6; C16): whole-request prepared-statement counts as in `StaffOrderPerformanceIT` (including the fixed authentication reads). Ordered; 4 tests:

- the failed list costs the same for 1 and 20 items and on its last and past-the-end pages;
- the per-Order read costs the same for one delivery and for Order F5 (three events, five deliveries, two follow-ups);
- a follow-up costs one `UPDATE` per listed pair: `count(N=8) - count(N=1) = 7`;
- `EXPLAIN` of the failed-list count and page over 10,000 Orders and 20,000 deliveries is printed, not asserted.

The Ticket 34 detail count stays `StaffOrderPerformanceIT`'s; the worker pass count is IT-26-08a's.

The seeded events and deliveries select the synthetic Orders by their `$argon2id$synthetic` verifier, not by a tracking pattern that a real `MW-XXXX-PXXX` number can match.
