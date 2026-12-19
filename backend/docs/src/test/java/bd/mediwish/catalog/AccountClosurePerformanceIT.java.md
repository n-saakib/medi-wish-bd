# `AccountClosurePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosurePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosurePerformanceIT.java)

Ticket 46 IT-46-06 (tags `integration`, `performance`; no cross-story tag in the plan): Hibernate prepared-statement counts of the request and of the progress read are equal for Customers with 0, 5 and 50 Orders (after a warm-up). The progress read of a Customer costs exactly one statement more than the same read refused `403` for a Moderator (the authentication and user read are shared), which pins "exactly one open-work count statement and none per Order" for E2 without naming the SQL; E1 is pinned as constant across the Order counts, and the fixed totals of E1 and E2 are recorded and pinned in T7 once measured. Restricted refusals (cart line, address create, checkout with a new placement) and unchanged reads (profile, address book, cart, history) cost the same for a SQL-closed account (the code path before Ticket 46) and for one closed through the route. Totals and the progress payload size are printed (`Ticket 46 IT-46-06 ...`).

Ticket 47 change: IT-46-06 a compares the request statement count for 1, 5 and 50 open Orders (a zero-work request now takes the immediate-completion branch and is only measured and printed, `IT-47-04` pins its cost); the progress comparison still uses 0, 5 and 50. IT-46-06 b gives both the SQL-closed and the route account one Placed Order, so the route account stays closing and the comparison stays like-for-like.

Test-run fix (2026-12-19): IT-46-06 b places each account's Order before seeding its saved cart (an account Order must match the saved cart).
