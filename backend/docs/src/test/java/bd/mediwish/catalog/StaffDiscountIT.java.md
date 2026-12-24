# `StaffDiscountIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffDiscountIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffDiscountIT.java)

## Purpose

Staff Discounts over real HTTP and PostgreSQL with a movable promotion calendar (fixed date 2020-01-15; the authentication clock is untouched). Eight tests:

- inclusive start and end dates transition without writing rows, unpriced Products stay null, and Ended lists are in newest-first order;
- one request keeps page counts, prices and derived history coherent across midnight, for a detail and a two-Product page;
- counts and history include losing Discounts and distinguish End-now (actor) from a calendar end (no actor); stored rows precede derived events on a tie; equal savings prefer the earlier start, then UUID string order;
- canceled scheduled Discounts cannot crowd an applied one out of the bounded history;
- Category moves change current prices and derived history, and a deactivated Category keeps its Discount;
- the lifecycle writes one audit row per change and nothing else (the update and end rows hold actor, request id and the changed values), and logs no names or values;
- one candidate query prices a whole page and derived history adds at most two statements;
- fifty Discount rows keep a bounded payload with batched names, counts and usernames.

`ConcurrentDiscountIT` reuses `assertPrice`. Role checks are in `RouteAccessIT`.
