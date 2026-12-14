# `RefundTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundTestApi.java)

Ticket 35 IT helper (test-first): builds refund fixtures through HTTP and SQL only (collected Orders, pending customer requests, excess records and voids, the section 4 log fixture), sends the account and guest submit, the review and the Refunds tab query, and checks the customer `payment` (exact keys, A6 consistency, no id, actor or source at any depth) and the staff `payment` (exact keys, money format, `openRefund`, `refundable` and `minApproval` rules). SQL reads return redacted request rows, refund outbox events and the written-state snapshot used by refusal checks.

Ticket 35 (W21): `written(orderId)` returns `CodCollectionTestApi.written`, which now carries the `refund_requests` rows, so they are not listed twice.

Merge with Ticket 38 (2026-12-13): `ACCOUNT_DETAIL_KEYS` gains `cancellation` after `status`, and `TRACKED_KEYS` is that list without `id`.

Ticket 36 (test-first): adds the record command helpers (`recordPath`, `recordBody` as the only body builder in contract key order, a default record at the Order's version with today's Dhaka date and a fresh reference), the Refunds to send tab query, `DHAKA`/`dhakaToday`/`withinDhakaDay` so date rows cannot straddle midnight, the `COMPLETED`/`REFUNDED` states, the customer `payment` keys with `refunded` and the `refund` record keys. The staff payment check requires `refund` exactly for `COMPLETED` entries, `refunded` equal to the sum of the Refunds, and `minApproval` equal to the record floor while an entry is `APPROVED`. SQL reads return the `refunds` rows (redacted `RefundRecord`) and the `REFUND_COMPLETED` events.

Ticket 43 (test-first): `STAFF_DETAIL_KEYS` now has `cancellationRequest` before `guestAccess`.
