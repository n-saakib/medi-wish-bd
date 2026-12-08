# `PaymentConfiguration.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentConfiguration.java)

Ticket 27. Servlet-only wiring (D16): binds `PaymentProperties`, creates `SslCommerzGateway` without IO, and registers a `SmartLifecycle` start check one phase before the web server (like Ticket 26's notification check). `validate(properties, profiles...)` throws `IllegalStateException` with `<setting> is required` for a blank base URL, store id, store password, callback base URL or empty page-origin list (in that order), and, outside the `local` and `test` profiles, `<setting> must use https outside the local and test profiles` for the base URL, callback base URL and each page origin. Messages name the setting, never the value. The public constants are the setting names and rule suffixes `ConfigurationIT` asserts. A non-web start creates none of this.
