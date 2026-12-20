# `StaffOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderRequestsTest.java)

Ticket 34 U-B1 for [`StaffOrderRequests`](../../../../../main/java/bd/mediwish/order/StaffOrderRequests.java.md): the queue accepts no query, either status and canonical pages up to 999,999,999, and refuses other keys, repeated or empty values, lower case, unknown statuses and non-canonical pages; only a lower-case canonical UUID names an Order; the confirm body is exactly one integral `version` from 0 to 2^53-1 (strings, fractions, exponent forms, `null`, negatives, extra keys, arrays and scalars are refused). 3 tests.

Ticket 37 (U-B2): the `review` key; `CANCELLED` refused as a queue status; the exact approve body; the reject reason edges of D10 (strip, 1 and 500 UTF-16 units including non-BMP boundaries, control characters, unpaired high or low surrogates refused, U+00A0/U+202F/U+FEFF kept); `Reject.toString` omits the reason.

Ticket 40: the queue accepts `READY_FOR_DELIVERY` (not lower case, not `OUT_FOR_DELIVERY`); the dispatch body accepts exactly a version and a lower-case canonical UUID string and refuses missing, extra, upper-case, unhyphenated, braced, padded, null, numeric or array ids and bad versions.

Ticket 41 (U-B3): the `FAILED_DELIVERY` filter, the returned body and the failed body under the note rule.

Ticket 52: the queue's `messages` key accepts only `FAILED` (with or without `page`) and refuses other values, lower case, empty, repeated, and combinations with `status` or `review`; existing `Queue` expectations gain `failedMessages = false`.

Ticket 42 U-B2: the `Queue` record gains `collectionDue`; the `collection` key takes only `DUE`, once, never with `status` or `review`; the record body (exact keys; canonical positive amount strings up to 11 integer digits and 2 decimals at scale 2; UTC `collectedAt` with seconds and at most six fraction digits, real dates only; `note` `null` or the shared free-text rule; a differing amount without a note still parses) and the void body (required reason); both text forms hold only the version. After the merge with Ticket 52, `Queue` expectations carry both flags and `messages=FAILED` is also refused with `collection=DUE` in either order.
Ticket 38 U-B2: `cancel` body `{version, reason}` with the reason edge cases (empty after strip, 500 vs 501 units, tab, lone surrogate, extra or missing key), returned as a `Reject`.

Ticket 39 (U-B4): the revise body is exactly `version`, `changes` and `note`; every bad shape (extra, missing or mistyped keys, 0 or 51 changes, line outside 1 to 50, quantity outside 0 to 98 or not an integer, a repeated line, a bad note) is refused; the text forms hold the version only.

Ticket 35 U-B2: the `refund` key takes only `PENDING` and no other filter; the review body is exact per outcome with a required stripped reason.

Ticket 36 U-B2: `Queue` carries the refund filter as a string; `refund=APPROVED` is accepted (alone, with `page`), still exclusive with every other filter, never repeated or in another case, and `COMPLETED` is refused; `theRefundRecordBodyIsExactWithAStrictDateAndAStrippedSingleLineReference` covers the exact key set, the version range, the amount regex, a strict calendar date (not real, timestamp, padded, other shapes, not a string), reference 1/100/101 units and every control character, U+2028/U+2029 or lone surrogate (a note keeps U+2028), note null versus absent versus bounds, and the redacted text form.

Ticket 43 U-B3: `requestCancellation` (exact keys, the two reason codes, the shared note rule, version edges, a redacted text form) and `coordinationNote` (exact keys, note rule, version edges, redacted text form).

## Ticket 65 (Bangla default)

Ticket 65 U-B8: the amount of the collection, refund-review (approve) and refund-record bodies maps Bengali digits before the canonical pattern (`৩১৬.৫০` gives `316.50`, `১০৪০` gives `1040.00`); a zero, 12 integer digits, a thousands separator, three decimals, a Bengali letter, Arabic-Indic digits and a leading zero are still refused. Passing since Ticket 65 T4 landed the production change.

Ticket 65 T4 correction: the seven-digit `১০০০১০০` in the refused list of the Bengali amount test is a valid amount; it is now the 12-digit `১০০০০০০০০০০০`, which the 11-digit limit refuses as it does with Latin digits.
