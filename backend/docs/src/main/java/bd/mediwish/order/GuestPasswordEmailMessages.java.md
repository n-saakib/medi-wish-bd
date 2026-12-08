# `GuestPasswordEmailMessages.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordEmailMessages.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordEmailMessages.java)

Ticket 32 email text from [`messages.properties`](../../../../resources/messages.properties.md): `guestPasswordEmail.subject` (no secret) and `guestPasswordEmail.body` with the Tracking Number and the display password (`XXXX-XXXX-XXXX`). `Rendered.toString` is redacted. `messageId` draws a nonsecret 20-symbol Crockford key (the [`TrackingNumbers`](TrackingNumbers.java.md) alphabet) used as the provider dedupe key and stored on the outcome row.
