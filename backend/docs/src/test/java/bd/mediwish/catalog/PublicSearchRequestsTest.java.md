# `PublicSearchRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchRequestsTest.java)

`PublicSearchRequests` without Spring: trimming, space collapsing and `Locale.ROOT` lower-casing; 2 to 100 characters after normalization and no control characters; one table of bodies outside the contract, including every bad `categoryId`, `price` and `sort`; optional fields read or defaulted; `page` 0 to 9; the price buckets; LIKE escaping; the fuzzy (4) and description (3) minimums. No failure carries the input. Bengali digits are not mapped (Ticket 65 U-B8).
