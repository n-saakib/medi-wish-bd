# `OrderHistoryRequests.java`

Source: [`src/main/java/bd/mediwish/order/OrderHistoryRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/OrderHistoryRequests.java)

Pure parsing of the two Ticket 33 inputs (contract 4.4):

- `page(query)`: the key set must be empty or exactly `{page}`; `page` must have one value matching `0|[1-9][0-9]{0,8}` (0-based, at most 999,999,999, no sign, leading zero, space or exponent). Absent means 0. Anything else (`userId`, `size`, `sort`, a repeated or empty `page`) throws `InvalidRequestException` (400).
- `orderId(raw)`: a lower-case canonical UUID, the shape `UUID.toString` prints (as `AddressBookController` accepts). Anything else throws `OrderNotFoundException`: a malformed id names no Order, so it answers like an unknown one.

Covered by `OrderHistoryRequestsTest` (U-B1, U-B2).

Ticket 38: `cancel(body)` accepts only an empty JSON object; any key (including `version`) is `400` (plan D5).

Ticket 35: `refundReason(body)`: exactly the key `reason`, parsed by `StaffOrderRequests.note` (a stripped JSON string of 1 to 500 characters; line feed allowed; other control characters and lone surrogates refused). Anything else is `400 INVALID_REQUEST`.
