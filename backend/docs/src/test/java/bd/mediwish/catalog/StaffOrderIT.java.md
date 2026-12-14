# `StaffOrderIT.java`

Source: [`src/test/java/bd/mediwish/catalog/StaffOrderIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/StaffOrderIT.java)

Ticket 34 IT-34-01 to IT-34-03 (tags `integration`, `contract`), real HTTP, PostgreSQL and the controlled notification providers; each case drains notification work afterwards.

- **Queue (C1).** With 23 Orders (guest and account, one confirmed), every tab's pages 0 and 1 equal the stored rows in the D10 order with the real `totalItems`; Admin's bodies equal Moderator's; no page is page 0; page 999,999,999 is `200` empty.
- **Guest confirm (C2, C4, C8, C9).** A guest Order with a review-required Medicine line and an Equipment line: the detail equals the placement answer, the stored lines and the typed address, with one `PLACED` history entry. The confirm writes one audit row (Moderator, version 1, the response's `X-Request-ID`) and no outbox row; only `version`, `status` and `history` change in the answer; review stays `PENDING` and payment `NOT_COLLECTED`; the Order row (without `status`, `version`) and its lines are unchanged.
- **Account confirms (C4, C5).** An account with an email gets one `ORDER_CONFIRMED` row at the audit time; one without an email gets none. Confirming a `CONFIRMED` Order with its current or its old version is `409 STALE_UPDATE` with no write.
- **Bounded input (C14, D2).** Bad queries `400`; unknown, upper-case, non-UUID and `notification-status` ids `404` on both routes; bad, empty and oversized bodies `400`, `text/plain` `415`; nothing written.
- **Closure (4.5).** A `CLOSURE_REQUESTED` owner's Order is listed, read and confirmed.
- **Concurrency and restart (C6, C12).** Two confirms with the same version behind a latch: one `200`, one `409`, one audit and one outbox row; a worker pass sends one `EMAIL` with the owner's subject and body and no `SMS`. A second confirmed Order survives a restart unfanned and is then sent once.
- **Rollback (C7).** A pre-seeded `ORDER_CONFIRMED` row makes the outbox insert fail: `500 INTERNAL_ERROR`, and status, version and audit are rolled back; once it is removed the confirm succeeds.

The static `queue` and `detail` assertions (exact keys at every level, `no-store`, no cookie) are reused by IT-34-04 and IT-34-06.

Ticket 45: the detail's key set now includes `guestAccess` (compared as a set, so its position is the implementation's): `{credentialVersion: 1}` for a guest Order, `null` for an account Order.

Ticket 37: the detail key set includes `reviews` (entries keyed `decision`, `contentsRevision`, `at`, `actor`, `reason`), and the expected queue items derive `review` as D2 does (rejection, approval of the current revision).

Ticket 40: the detail key set includes `deliveryPerson` (null, or exactly `{username, eligible}` with a boolean `eligible`) and `assignments` (entries keyed exactly `deliveryPerson`, `at`, `actor`).

Ticket 41: each history entry has exactly `status`, `at`, `actor`, `note`; `note` is non-null exactly for `FAILED_DELIVERY`.

Ticket 42 (W17): the uncollected payment is asserted as the full widened object (`notCollected(total)`: `payable` equals the summary total, `collected` and `excess` `"0.00"`, no entries); the detail key checks cover the six payment keys and each collection entry's eight keys.
Ticket 38 (D17): history entries are keyed exactly `status`, `at`, `actor`, `note`, `byCustomer`; these tests make no staff cancellation, so `note` is still set only on `FAILED_DELIVERY` here.

Ticket 38 implementation fixes (2026-12-13): the expected `PLACED` entry carries `byCustomer: false`, and the shared detail check accepts a note on a `CANCELLED` entry (a staff cancellation's reason), since `ManualReviewTestApi.detail` reads cancelled Orders through it.

Ticket 39: the exact detail keys gain `revision` and `revisions`, the line keys `line`, `originalQuantity` and `originalLineTotal`, the summary `originalTotal`; the placement answer's four-key summary is compared with `originalTotal` added (equal to `total` for an unrevised Order), and the stored lines are compared with current equal to original.

Ticket 35 (W21, test-first): the detail key check and `notCollected(total)` cover the twelve A7 payment keys (`refunded`, `openRefund` and `refundable` `"0.00"`, `minApproval` null, `ownOrder` false, `refunds` empty for staff who did not place the Order); `notCollected` is a `LinkedHashMap`. Until the Ticket 35 implementation lands, this IT and every IT that reuses `StaffOrderIT.detail` fail at that check.

Ticket 43 (test-first): the staff detail pin has `cancellationRequest` before `guestAccess` (a `null` or the exact request object), and the queue item pin has nine keys with the Boolean `cancellationRequested` directly after `status`.

Ticket 43 (implementation): `stored(...)` also selects `cancellationRequested` (Out or Failed with a request row), so the stored queue item equals the answer.
