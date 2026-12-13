# `GuestOrderSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/GuestOrderSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/GuestOrderSecurityTest.java)

Ticket 30 U-B5 for the guest Order matchers in [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md): the three routes are public and never Bearer routes; the lookup and the end-access command need the CSRF pair while the read does not, and the `403` answers carry `no-store` and `X-Request-ID`; the lookup body is limited to 16 KiB (one byte over is `400 INVALID_REQUEST`, exactly 16 KiB passes); other methods and paths stay denied.

Ticket 38 U-B8: the guest cancel is public, never a Bearer route, needs the CSRF token and its body is limited to 16 KiB.
