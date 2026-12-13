# `StaffOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java)

Ticket 34 U-B1 for [`StaffOrderRequests`](../../../../../main/java/bd/mediwish/order/StaffOrderRequests.java.md): the queue accepts no query, either status and canonical pages up to 999,999,999, and refuses other keys, repeated or empty values, lower case, unknown statuses and non-canonical pages; only a lower-case canonical UUID names an Order; the confirm body is exactly one integral `version` from 0 to 2^53-1 (strings, fractions, exponent forms, `null`, negatives, extra keys, arrays and scalars are refused). 3 tests.

Ticket 37 (U-B2): the `review` key; `CANCELLED` refused as a queue status; the exact approve body; the reject reason edges of D10 (strip, 1 and 500 UTF-16 units including non-BMP boundaries, control characters, unpaired high or low surrogates refused, U+00A0/U+202F/U+FEFF kept); `Reject.toString` omits the reason.

Ticket 40: the queue accepts `READY_FOR_DELIVERY` (not lower case, not `OUT_FOR_DELIVERY`); the dispatch body accepts exactly a version and a lower-case canonical UUID string and refuses missing, extra, upper-case, unhyphenated, braced, padded, null, numeric or array ids and bad versions.

Ticket 41 (U-B3): the `FAILED_DELIVERY` filter, the returned body and the failed body under the note rule.

Ticket 52: the queue's `messages` key accepts only `FAILED` (with or without `page`) and refuses other values, lower case, empty, repeated, and combinations with `status` or `review`; existing `Queue` expectations gain `failedMessages = false`.

Ticket 38 U-B2: `cancel` body `{version, reason}` with the reason edge cases (empty after strip, 500 vs 501 units, tab, lone surrogate, extra or missing key); `Cancel.toString` hides the reason.
