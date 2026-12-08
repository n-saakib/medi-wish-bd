# `GuestOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderServiceTest.java)

Ticket 30 U-B4 for [`GuestOrderService`](../../../../../main/java/bd/mediwish/order/GuestOrderService.java.md) with mocks: an unknown Tracking Number verifies against the dummy and fails; a wrong password fails and the right one issues access for that Order and version; the read uses the token's exact version; an invalid token reads nothing; the tracked Order is the detail without its id; a limiter refusal reads nothing.
