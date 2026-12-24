# `GuestOrderAccessTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderAccessTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderAccessTest.java)

Ticket 30 U-B3 for [`GuestOrderAccess`](../../../../../main/java/bd/mediwish/order/GuestOrderAccess.java.md) with a synthetic key and a mutable clock: an issued token names its Order and version until it expires and holds exactly the seven expected claims, so no Tracking Number, password or recipient; one table refuses every token that is not a current grant (no `exp` or `iat`, a future `iat`, another key, type, audience or issuer, a missing or malformed `sub` or `ver`); a lifetime below 1 second is refused; the cookie attributes (secure and not).
