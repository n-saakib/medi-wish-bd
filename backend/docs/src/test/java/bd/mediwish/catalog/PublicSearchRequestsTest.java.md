# `PublicSearchRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java)

Spring-free unit tests of `PublicSearchRequests`: trimming, whitespace and non-breaking-space collapsing, `Locale.ROOT` lower-casing under a Turkish default locale, control-character rejection, the 2/100-character caps after normalization, body shape (non-object, array, extra key, missing, number or null `q`), `categoryId` case and invalid values, exact `price`/`sort` enum names and defaults, `page` 0–9 with decimal, string and overflowing values rejected, the four bucket bounds, LIKE escaping (backslash first) and its wildcards, the fuzzy (4) and description (3) minimums, and that no failure carries the input. 13 tests.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 negative: public search text is not digit-mapped, so `Napa ৫০০` is searched as typed. Passes today.
