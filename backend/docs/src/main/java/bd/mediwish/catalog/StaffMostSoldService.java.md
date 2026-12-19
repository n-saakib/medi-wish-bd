# `StaffMostSoldService.java`

`read()` returns the stored ranking for staff (Ticket 49 D8): `MostSoldRanking.run()` then `MostSoldRanking.top()`, exactly two statements in one repeatable-read read-only transaction, so the run record and the items belong to one run. The window dates come from the stored instants, which are Dhaka midnights: `windowStart` is the Dhaka date of `window_start` and `windowEnd` the Dhaka date of `window_end` minus one day. The items are the same Products in the same order as the public read, with units. It never triggers a calculation.
