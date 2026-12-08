# `PlacementOutcome.java`

Source: [`src/main/java/bd/mediwish/order/PlacementOutcome.java`](../../../../../../../src/main/java/bd/mediwish/order/PlacementOutcome.java)

What a placement answers (Ticket 25): `OrderSummary(trackingNumber, placedAt, items, saving, deliveryFee, total)`, whether it was `replayed`, and the guest password for a new guest Order only. Factories `created`, `createdForGuest` (requires the password) and `replayed`; the compact constructor refuses a password on a replay. `toString` shows only `replayed`, never the Tracking Number or password.

Ticket 32 adds `passwordEmail`: `createdForGuest(order, guestPassword, passwordEmail)`; the compact constructor refuses `passwordEmail` without a password.
## Ticket 27 online payment start

`OrderSummary` gains `status` and `paymentMethod`, read from the stored Order on a replay.
