# `PaymentProperties.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentProperties.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentProperties.java)

Ticket 27. `@ConfigurationProperties("app.payments")`: `connectTimeout`, `providerTimeout`, `callbackBaseUrl` (this API's public origin, from which the return URLs are built) and `sslcommerz` (`baseUrl`, `storeId`, `storePassword`, `gatewayPageOrigins`). The nested record's `toString` is `Sslcommerz[]`, so store values never print. No SSLCommerz value has a default; the start rules are `PaymentConfiguration`'s.
