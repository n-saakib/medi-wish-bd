# `GuestOrderAccessTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderAccessTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderAccessTest.java)

Ticket 30 U-B3 for [`GuestOrderAccess`](../../../../../main/java/bd/mediwish/order/GuestOrderAccess.java.md) with a synthetic key and a mutable clock: an issued token names its Order and version until it expires; tokens without `exp` or `iat`, with a future `iat`, another key, type, audience or issuer, or a missing or malformed `sub` or `ver` are refused; a lifetime below 1 second is refused; the cookie attributes (secure and not). 6 tests.
