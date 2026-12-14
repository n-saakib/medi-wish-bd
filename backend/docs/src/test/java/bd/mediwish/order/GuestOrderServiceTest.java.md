# `GuestOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderServiceTest.java)

Ticket 30 U-B4 for [`GuestOrderService`](../../../../../main/java/bd/mediwish/order/GuestOrderService.java.md) with mocks: an unknown Tracking Number verifies against the dummy and fails; a wrong password fails and the right one issues access for that Order and version; the read uses the token's exact version; an invalid token reads nothing; the tracked Order is the detail without its id; a limiter refusal reads nothing.

Ticket 38 U-B4: the view follows the cutoff; `cancel` locks the Order before it reads the cutoff (`InOrder`) and writes the status, a `by_customer` status change with no actor and `ORDER_CANCELLED` at one `now`; every refusal is `409` with no write; an invalid grant is `401` with no write.

Ticket 39: builders take the original quantity and the original total.

Ticket 35 U-B4: `current` attaches the payment (active collection and latest request, read once and only for a granted Order); the record components end with `payment`.

Merge with Ticket 38 (2026-12-13): the service is built with both tickets' dependencies, and the expected views carry `cancellation` and `payment`.

Ticket 36: `latestVisible` is stubbed with R = 0; the payment is built with `refunded` `"0.00"`.

Ticket 43 U-B5: `guestDetail` stubs return `Found`; a new test shows the guest view's `REQUESTED` and `SUPPORT` for Out and Failed, and `NONE` for Delivered and Returned.
