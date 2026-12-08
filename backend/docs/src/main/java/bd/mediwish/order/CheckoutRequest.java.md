# `CheckoutRequest.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutRequest.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutRequest.java)

A parsed placement body (Ticket 25, contract 4.3): `placementId`, the `lines` (Product id and quantity, in request order), either `savedAddressId` or a validated manual `address`, and the `expectedTotal` the shopper reviewed. Nested `Mode` is `GUEST` or `ACCOUNT`.

`toString` is redacted: it shows only the placement id, the line count and whether a saved address is used, never address fields or the total.

Ticket 32 adds `email`, the normalized optional guest checkout email (null when absent; always null for an account placement). Shorter constructors keep callers without it: one with the payment method and no email, and two cash on delivery forms (with an email, and without). `toString` shows only whether an email is present.

## Ticket 27 online payment start

A component `paymentMethod` (`PaymentMethod`) carries the chosen method, before Ticket 32's `email`; `toString` shows it.
