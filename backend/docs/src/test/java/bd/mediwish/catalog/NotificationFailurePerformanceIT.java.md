# `NotificationFailurePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailurePerformanceIT.java)

Ticket 52 IT-52-07 (tags `integration`, `performance`; AC6; C16): whole-request prepared-statement counts as in `StaffOrderPerformanceIT` (including the fixed authentication reads). Ordered; 4 tests:

- the failed list costs the same for 1 and 20 items and on its last and past-the-end pages;
- the per-Order read costs the same for one delivery and for Order F5 (three events, five deliveries, two follow-ups);
- on Order L (amended 2026-12-10 after Ticket 41: 199 events, 397 deliveries seeded `FAILED`/`REJECTED`) a follow-up costs one `UPDATE` per listed triple: N=1, then N=200 (the acknowledged one included), then the remaining 197, asserting `count(N=200) - count(N=1) = 199` and N=1 = the read + 1; the request body (≤ 16 KiB) is printed; the fully followed-up read (by a staff user with a 20-character username) costs the same as one delivery's, stays within 256 KiB and its size is printed;
- `EXPLAIN` of the failed-list count and page over 10,000 Orders and 20,000 deliveries is printed, not asserted.

The Ticket 34 detail count stays `StaffOrderPerformanceIT`'s; the worker pass count is IT-26-08a's.

The seeded events and deliveries select the synthetic Orders by their `$argon2id$synthetic` verifier, not by a tracking pattern that a real `MW-XXXX-PXXX` number can match.
