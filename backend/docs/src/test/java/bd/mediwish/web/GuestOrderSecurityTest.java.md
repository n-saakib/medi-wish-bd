# `GuestOrderSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/GuestOrderSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/GuestOrderSecurityTest.java)

Ticket 30 U-B5 for the guest Order matchers in [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md): the three routes are public and never Bearer routes; the lookup and the end-access command need the CSRF pair while the read does not; other methods and paths stay denied.
