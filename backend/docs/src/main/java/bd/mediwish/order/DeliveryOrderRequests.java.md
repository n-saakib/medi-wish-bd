# `DeliveryOrderRequests.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryOrderRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryOrderRequests.java)

Ticket 40 input parsing for the delivery routes (contract 4.5). Every refusal is `InvalidRequestException` (`400 INVALID_REQUEST`) except the Order id.

- `list(query)`: exactly `status` (required, `READY_FOR_DELIVERY` or `OUT_FOR_DELIVERY`, case-sensitive) and optional `page` (`0|[1-9][0-9]{0,8}`, absent means 0). Any other key (`size`, `review`, …), a repeated or empty value, or a non-canonical number is refused. Returns `Query(status, page)`.
- `orderId(raw)`: delegates to `OrderHistoryRequests.orderId`; anything but a lower-case canonical UUID is `OrderNotFoundException`, so it answers like an Order outside the caller's list.
- `pickupVersion(body)`: the Ticket 34 confirm body, exactly `{"version": n}` with 0 ≤ n ≤ 2^53−1.

Covered by `DeliveryOrderRequestsTest`.

Ticket 41: `deliveredVersion(body)` (exactly `version`, as pickup) and `failedBody(body)`, which returns the shared `StaffOrderRequests.Failed` (exactly `version` and `note`, the note under the T37-REASON rule). The outcome statuses are not list filters (`400`).
