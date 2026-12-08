# `GuestPasswordRequests.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordRequests.java)

Ticket 45 strict parsing of the regeneration command (plan D2). `regenerate(body)` accepts exactly the five keys `commandId`, `credentialVersion`, `methods`, `outcome` and `note`; anything else is `InvalidRequestException` (`400`), which echoes nothing.

- `commandId`: a UUID string in either case (stored lower case).
- `credentialVersion`: a JSON integer from 1 to 2^31-1.
- `methods`: 1 to 4 distinct known `Method` values (`ADDRESS`, `CALLBACK`, `OTHER`, `PRODUCTS`); a duplicate, unknown or empty list is refused. `methods(set)` is the stored form, names in name order joined by commas, so the audit text is stable for any input order.
- `outcome`: `VERIFIED` or `NOT_VERIFIED`.
- `note`: a string of 1 to 500 characters after stripping, with no control character except a line feed.

`Regenerate.toString()` omits the note, so a logged command never carries the reason.

Covered by `GuestPasswordRequestsTest`.
