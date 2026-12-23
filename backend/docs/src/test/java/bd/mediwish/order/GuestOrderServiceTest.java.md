# `GuestOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderServiceTest.java)

Ticket 30 U-B4 for [`GuestOrderService`](../../../../../main/java/bd/mediwish/order/GuestOrderService.java.md) with mocks: a limiter refusal reads nothing; an unknown Tracking Number verifies against the dummy and fails; a wrong password fails and the right one issues access for that Order and version; `current` reads the Order only at the token's exact version and returns the guest view with lines, payment and cancellation; an invalid token reads nothing. The view's keys (no id, no credential) are [`OrderHistoryViewsTest`](OrderHistoryViewsTest.java.md)'s.

Ticket 38 U-B4 and Ticket 43 U-B5: the view follows the cutoff, and an Out or Failed Order with a request reads `REQUESTED`; `cancel` locks the Order before it reads the cutoff (`InOrder`) and writes the status, a `by_customer` status change with no actor and `ORDER_CANCELLED` at one `now`; a refusal is stale with no write; no current grant is `401` with no write.
