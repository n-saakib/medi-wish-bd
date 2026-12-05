# `PublicCartRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java)

Unit tests of `PublicCartRequests.parse` without Spring (Ticket 23 U-B1 to U-B10): 0, 1 and 50 lines accepted in request order; 51 lines refused; a client `price`, `unitPrice`, `total` or other line key refused (V1); an unknown top-level key, `{}` and non-object bodies refused; quantity only an integral number 1-99 (0, 100, -1, `"2"`, 2.5, 2.0, 99.0, 1e2, `true`, `null`, missing and values beyond `int` refused); `lines` required as an array; every line an object (V1); `productId` a UUID in either case; a duplicate id refused also in another case; no quantity default. A final case checks that no failure carries the input. 11 tests.

Ticket 24 adds `extractedLinesAndQuantityApplyTheQuoteRules`: the public `lines` and `quantity` helpers apply the same rules as `parse`. 12 tests.
