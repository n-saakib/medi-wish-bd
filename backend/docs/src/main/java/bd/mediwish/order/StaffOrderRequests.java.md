# `StaffOrderRequests.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderRequests.java)

Pure parsing of the Ticket 34 inputs (contract 4.2 to 4.4, D10, D12):

- `queue(query)` → `Queue(status, page)`: only the keys `status` and `page`, each at most once with one non-empty value. `status` is `PLACED` or `CONFIRMED` (absent means all, `null`); `page` matches `0|[1-9][0-9]{0,8}` (absent means 0). Any other key, a repeated or empty value, lower case or another status throws `InvalidRequestException` (400).
- `orderId(raw)`: delegates to `OrderHistoryRequests.orderId`, so only a lower-case canonical UUID names an Order; anything else is `OrderNotFoundException` (404).
- `confirmVersion(body)`: the body must be a JSON object with exactly the key `version`, an integral number from 0 to 2^53-1 (no string, fraction, exponent form, `null` or negative). Anything else throws `InvalidRequestException`.

Covered by `StaffOrderRequestsTest` (U-B1).

Ticket 37: the queue key `review` (only `PENDING`, never with `status`); `approveVersion` (exactly `version`); `reject` (exactly `version` and `reason`; the reason is a string, stripped with `String.strip()`, 1 to 500 UTF-16 code units, no control character except line feed, D10; no unpaired UTF-16 surrogate, which PgJDBC would store as `?`). `Reject.toString()` omits the reason.

Ticket 40:

- `STATUSES` adds `READY_FOR_DELIVERY` for the staff queue filter.
- `dispatch(body)`: the ready and assignment body, exactly `{"version": n, "deliveryPersonId": "<uuid>"}`; the version as in confirm, the id a JSON string holding a lower-case canonical UUID. Anything else is `400`. Returns `Dispatch(version, deliveryPersonId)`.

Ticket 41: `FAILED_DELIVERY` is a queue filter; `failed(body)` returns `Failed(version, note)` (exactly two keys) and `returnedVersion(body)` exactly `version`. The free-text rule is extracted as `note(value)` and shared with the rejection reason: 1–500 UTF-16 units after strip, no control character but LF, no lone surrogate. `Failed.toString()` holds only the version (D24).

Ticket 52:

- `QUEUE_KEYS` adds `messages`; its only value is `FAILED`, and it is exclusive with `status` and `review` (a repeated or other value, or a combination, is `400`). `Queue` gains `failedMessages`.

Ticket 42 (C2, C3, C5):

- Queue key `collection`: only `DUE`, never with `status`, `review` or (Ticket 52) `messages`, once. With both tickets the record is `Queue(status, reviewPending, collectionDue, failedMessages, page)` and `QUEUE_KEYS` is `status`, `review`, `collection`, `messages`, `page`.
- `collection(body)`: exactly `version`, `amount`, `collectedAt`, `note`. `amount` is a JSON string `(0|[1-9][0-9]{0,10})(\.[0-9]{1,2})?`, positive, returned at scale 2; `collectedAt` a JSON string `YYYY-MM-DDTHH:MM:SS[.ffffff]Z` that `Instant.parse` accepts (no offset, no leap second, real dates); `note` is `null` or the shared free-text rule. An amount that differs from the payable total still parses: the OD5 note rule needs the payable total and runs in the service after the lock. Returns `Collection(version, amount, collectedAt, note)`.
- `voidCollection(body)`: exactly `version` and `reason` (required, the shared free-text rule) → `VoidCollection(version, reason)`.
- Both records' `toString()` hold the version only (D18).
Ticket 38: `cancel(body)` is the reject rule and returns a `Reject` (no separate record): exactly `{version, reason}`, the reason under the existing `note` rule (1–500 UTF-16 units after `strip()`, no control character but line feed, no unpaired surrogate); `Reject.toString` shows only the version. Staff cancel therefore reuses the rejection body rule (`cancel(body)` = `reject(body)`): a change to the rejection reason rule changes cancellation too.

Ticket 39: `revise(JsonNode)` accepts exactly `version`, `changes` (1 to 50 objects with exactly `line` 1 to 50, no repeats, and `quantity` 0 to 98, JSON integers) and `note` under the existing `note` rule (1 to 500 units after strip, no control character but a line feed, no unpaired surrogate); anything else is `400`. `Revise.toString` is `Revise[version=n]`. Covered by `StaffOrderRequestsTest`.

Ticket 35: the queue key `refund` accepts only `PENDING` and never with another filter (`Queue.refundPending`). `refundReview(body)`: `APPROVE` takes exactly `version`, `outcome`, `amount` and `reason`; `REJECT` takes exactly `version`, `outcome` and `reason`; `amount` uses the collection amount rules; `reason` uses `note`. `Review`'s text form holds only the version and outcome.

Ticket 36: the queue key `refund` accepts `PENDING` or `APPROVED` and is still exclusive with the other filters (`Queue`'s fifth component is the string). `refundRecord(body)`: exactly `version`, `amount`, `refundedOn`, `reference`, `note`. `amount` follows the collection amount rules; `refundedOn` must match `YYYY-MM-DD` and be a real calendar date (strict `LocalDate.parse`); `reference` is stripped, 1 to 100 UTF-16 units with no control character at all, no U+2028/U+2029 line or paragraph separator (a single line; a note still allows them) and no unpaired surrogate; `note` is `null` or the existing `note` rule (1 to 500, line feed allowed). `RefundRecordBody`'s text form shows only the version. Every deviation is `InvalidRequestException` with nothing echoed.

Ticket 43 (D2, D19): `requestCancellation(body)` accepts exactly `version`, `reason` and `note`; `reason` must be a JSON string exactly `CUSTOMER_REQUEST` or `STORE_CAUSED` (case, whitespace, `null`, numbers and unknown codes are `400`), `note` follows the shared `note` rule (stripped, 1 to 500 characters, no control characters or lone surrogates). `coordinationNote(body)` accepts exactly `version` and `note`. `RequestCancellation` and `CoordinationNote` text forms hold the version (and reason) but never the note. Covered by `StaffOrderRequestsTest`.

Ticket 65: `amount` (the collection, refund-review approve and refund-record bodies) maps Bengali digits to Latin ([`BengaliDigits`](../user/BengaliDigits.java.md)) before the canonical `AMOUNT` pattern, so the Latin pattern, the 11-digit and 2-decimal limits and the positive check are unchanged. Reasons, notes, references and ids are never mapped. Covered by `StaffOrderRequestsTest`.
