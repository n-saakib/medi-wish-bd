# `PaymentControllerTest.java`

Source: [`src/test/java/bd/mediwish/payment/PaymentControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/payment/PaymentControllerTest.java)

Ticket 27 U-B9: standalone MockMvc over a mocked service. Exact `201`/`200` bodies (`gatewayUrl` only for `OPEN`, amount `117.20`); the four payment codes and `404` with their `messages.properties` text and nothing echoed; malformed bodies, extra or missing keys, bad amounts, keys and Tracking Numbers are `400`; a missing binding is `403` before the body is read; `text/plain` is `415`; every answer is `no-store`; a Tracking Number is normalized before the service.
