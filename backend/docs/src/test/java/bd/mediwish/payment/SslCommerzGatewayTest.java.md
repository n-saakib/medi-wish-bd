# `SslCommerzGatewayTest.java`

Source: [`src/test/java/bd/mediwish/payment/SslCommerzGatewayTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/SslCommerzGatewayTest.java)

Ticket 27 U-B6: the real adapter against its own loopback JDK `HttpServer` (the committed `ControlledSslCommerz` is package-private to the IT package; the ITs cover the adapter against it). Exact form fields in order with amount formatting, no `cus_email` for a guest and never `ipn_url`; `Opened` for an allowed page; `Refused` for `FAILED` and a refused connection; `Unknown` for a foreign or missing URL, non-JSON, a non-object, another status, `503`, `429`, `400`, a `500` carrying a URL, a reset and a held answer (bounded by the provider timeout); overlong URL and session key; origin normalization; no secret or personal value in any `toString`.
