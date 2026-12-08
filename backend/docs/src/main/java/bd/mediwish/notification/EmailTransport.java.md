# `EmailTransport.java`

Source: [`src/main/java/bd/mediwish/notification/EmailTransport.java`](../../../../../../../src/main/java/bd/mediwish/notification/EmailTransport.java)

Ticket 26 public port for one email send: `SendResult send(OutgoingEmail)`. Same rules as [`SmsGateway`](SmsGateway.java.md): functional, `capture` in production for now, an exception counts as `PROVIDER_UNKNOWN`.
