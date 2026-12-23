# `DiscountRulesTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DiscountRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiscountRulesTest.java)

The pure Discount rules, the Dhaka calendar and the derived history.

- Create needs today or later and an inclusive end; a started Discount keeps its start, a scheduled one may move but not into the past, a new end may be today but may not rewrite history and an ended Discount cannot change.
- A percentage is 1 to 99; a flat amount must be strictly below a known Selling Price.
- `DiscountCalendar.today()` turns over at Asia/Dhaka midnight, also across a year, with a UTC clock.
- `DiscountHistory.entries` gives a start at Dhaka midnight, then an end by hand (stored instant and username) or after the inclusive last day (no actor), and nothing for a Discount that ended before it started or starts later.
