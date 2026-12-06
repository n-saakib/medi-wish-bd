# `GuestCheckoutCookieTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestCheckoutCookieTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestCheckoutCookieTest.java)

Ticket 25 U-B19 for [`GuestCheckoutCookie`](../../../../../main/java/bd/mediwish/order/GuestCheckoutCookie.java.md): a new binding is a random 43-character `HttpOnly`, `SameSite=Lax` session cookie on `/api/checkout` (`Secure` when configured); a usable existing value is set again unchanged and an unusable one (blank, short such as `a`, duplicated) replaced; placement needs exactly one usable value of the issued shape (43 Base64url characters: 42, 44, padded or blank values are refused) and uses only its SHA-256. 3 tests.
