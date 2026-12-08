# `PaymentConfigurationTest.java`

Source: [`src/test/java/bd/mediwish/payment/PaymentConfigurationTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/PaymentConfigurationTest.java)

Ticket 27 U-B8: each blank required setting is named with `is required` (never the value); `https` is required outside `local`/`test` for the base URL, callback base URL and each page origin, and not inside them; in every profile a base URL, callback base URL or page origin the adapter cannot read (no scheme, bad port, wildcard host, user info, `ftp`) is refused naming the setting; a base URL with a path (the full endpoint pasted), a query or a fragment is refused in every profile with the origin rule, naming the setting and not the value, while an origin with or without a trailing `/` passes; a missing, zero or negative timeout is refused by `validate` and by the gateway bean method; the start check runs before the web server phase and refuses.
