# `PaymentConfigurationTest.java`

Source: [`src/test/java/bd/mediwish/payment/PaymentConfigurationTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/PaymentConfigurationTest.java)

Ticket 27 U-B8: each blank required setting is named with `is required` (never the value); `https` is required outside `local`/`test` for the base URL, callback base URL and each page origin, and not inside them; the start check runs before the web server phase and refuses.
