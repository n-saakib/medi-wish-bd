# `OrderHistoryViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java)

Ticket 33 U-B4: a page and a detail serialize to exactly the contract 4.2 and 4.3 JSON, keys in order (an empty page too); money `17.2` is `"17.20"`, `0` is `"0.00"`, `1E+2` is `"100.00"`; `placedAt` keeps microseconds, milliseconds or whole seconds as `Instant.toString` prints them.

Ticket 38 U-B7: `cancellation` follows `status` in the account detail JSON and in the guest `TrackedOrder` keys for every option; `withLines` keeps it.

Ticket 39 (U-B7): the exact detail JSON carries `originalQuantity` and `originalTotal`, in key order, and nothing else.
