# `PaymentRequests.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentRequests.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentRequests.java)

Ticket 27. Strict initiation body parser (impl 4.3). The body must be an object with exactly `trackingNumber`, `attemptKey` and `expectedAmount`, all strings. The Tracking Number is normalized like the Ticket 30 lookup (`TrackingNumbers.normalize`: ASCII, stripped, upper-cased, `MW-XXXX-XXXX`); the key must be a UUID; the amount must match `[0-9]{1,11}\.[0-9]{2}`, the format of placement's `expectedTotal`. Every failure is `400 INVALID_REQUEST` and echoes nothing. Reuses `CatalogRequests` helpers.
