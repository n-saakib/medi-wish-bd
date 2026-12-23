# `PublicCartRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartRequestsTest.java)

`PublicCartRequests.parse` without Spring (Ticket 23 U-B1 to U-B10): 0, 1 and 50 lines kept in request order and 51 refused; one table of every body outside the contract (unknown keys such as a client price, non-object bodies and lines, a missing or non-array `lines`, a repeated Product in any case); `quantity` only an integral number from 1 to 99 with no default; `productId` a UUID in either case. No failure carries the input. The public `lines` and `quantity` helpers that the account cart and checkout reuse are proven through `parse`.
