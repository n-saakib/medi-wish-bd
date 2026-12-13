# `GuestOrderRequests.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderRequests.java)

Ticket 30 lookup body parsing. `parse(bytes, mapper)` accepts a JSON object with exactly the text keys `trackingNumber` and `password` (a missing, extra, null or non-text key, a non-object or unreadable body is `InvalidRequestException`, `400 INVALID_REQUEST`). The Tracking Number goes through `TrackingNumbers.normalize`; the password must be ASCII, is stripped, canonicalized by `GuestPasswords.canonical` (display hyphens and case removed) and must then be 12 Crockford symbols. `Lookup(trackingNumber, password)` redacts both values in `toString`. Covered by `GuestOrderRequestsTest` (U-B1).

Ticket 32 shares the parsing: `pair(node)` reads the `trackingNumber` and canonical `password` of an already-read object, and `read` and `text` are package-visible, so [`GuestPasswordEmailRequests`](GuestPasswordEmailRequests.java.md) applies the same rules.

Ticket 38: `cancel(body, json)` parses the raw body and applies the same exactly-`{}` rule as the account cancel.
