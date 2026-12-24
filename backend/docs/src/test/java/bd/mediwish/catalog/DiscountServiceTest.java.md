# `DiscountServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DiscountServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiscountServiceTest.java)

`DiscountService` with repository fakes.

- Only an Admin can create or end, before any persistence access.
- A new create writes one change row at microsecond precision and marks the catalog changed once; an unknown Product or Category, an inactive Category or a flat value equal to the Selling Price writes nothing.
- A create replay precedes the calendar and target rules and compares values, not scale; changed content is an ID conflict.
- An identical update precedes the version check; a changed one at an old version is stale, 101 percent is refused and an end at an old version is stale; update and end of an unknown ID are not found. Ending an ended Discount is a read-only replay at its current or an old version.
- Update and end each mark the catalog changed; no replay or refusal does.
- A mixed page keeps the names and member counts of a Product and a Category with the same UUID, with one batch lookup each; tab counts do not depend on the selected status.
