# `OrderHistoryRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryRequestsTest.java)

Ticket 33 U-B1 and U-B2. `page`: absent is 0; `0`, `1` and `999999999` are accepted; `-1`, `01`, `1.0`, leading or trailing space, `1e3`, `abc`, empty, `1000000000`, `+1`, a non-ASCII digit, a null or repeated value, and any other key (alone or beside `page`: `userId`, `size`, `sort`, `Page`) are `InvalidRequestException`. `orderId`: a lower-case canonical UUID is accepted; upper case, braces, no hyphens, 35 or 37 characters, empty, `..`, a leading or trailing space, a misplaced hyphen and null are `OrderNotFoundException`.

Ticket 38 U-B2: the cancel body is exactly `{}`; any key (including `version`), an array or null is `400`.

Ticket 35 U-B2: `refundReason` accepts exactly one stripped `reason` (500 characters, line feed) and refuses a missing, blank, 501-character or NUL reason, an extra key, a non-object and null. The reason is the shared staff note rule, whose full table is in [`StaffOrderRequestsTest`](StaffOrderRequestsTest.java.md).
