# `SmsGateway.java`

Source: [`src/main/java/bd/mediwish/notification/SmsGateway.java`](../../../../../../../src/main/java/bd/mediwish/notification/SmsGateway.java)

Ticket 26 public port for one SMS send: `SendResult send(OutgoingSms)`. A functional interface so tests can register a `@Primary` lambda or class (`ControlledNotificationProviders`). Production wires the `capture` adapter; the SSL Wireless adapter is deferred (D2). An implementation must answer within `provider-timeout`; a thrown exception is recorded as `PROVIDER_UNKNOWN`.
