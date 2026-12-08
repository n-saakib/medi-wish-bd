# `CheckoutSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/CheckoutSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/CheckoutSecurityTest.java)

Ticket 25 U-B22 for the `SecurityConfiguration` matchers: the four routes sit in their matchers; any role places an account Order without CSRF while anonymous is `401`; an oversized body is refused before authentication on every command; the guest commands are anonymous but need the CSRF token, and the fee read is public; other methods and paths under the new prefixes are denied. 5 tests.

Ticket 32 adds `GET /api/checkout/options` (public) and `POST /api/checkout/guest-orders/password-email` (anonymous with CSRF, pre-authorization body limit, other methods and the trailing slash denied).
