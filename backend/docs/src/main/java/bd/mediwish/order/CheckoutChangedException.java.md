# `CheckoutChangedException.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutChangedException.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutChangedException.java)

Signal for `409 CHECKOUT_CHANGED` (Ticket 25): a requested Product is missing, inactive or unpriced, the priced total differs from `expectedTotal`, or an account's stored cart no longer equals the requested lines. Nothing is written. No message or data is carried.
