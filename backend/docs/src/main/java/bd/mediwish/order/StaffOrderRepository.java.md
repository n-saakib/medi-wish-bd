# `StaffOrderRepository.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderRepository.java)

Ticket 34 native SQL through the `EntityManager`, in the caller's transaction.

| Method | Statement |
| --- | --- |
| `count(status)` | `count(*)` of `orders`, optionally `WHERE status = :status` |
| `page(status, offset, limit)` | one page of `orders`: `PLACED` oldest first (`placed_at ASC, id ASC`), `CONFIRMED` and all newest first (`DESC`); the guest flag is `customer_user_id IS NULL` and the review flag an `EXISTS` over the lines' `require_validation` |
| `header(id)` | the Order's snapshot columns, `version` and the guest flag |
| `lines(id)` | the line snapshot in `line_number` order |
| `history(id)` | `order_status_changes` by `order_version` alone (Ticket 41: statuses repeat through retries, so the application clock must not decide the order), with the actor's username (`LEFT JOIN users`, `null` once the actor is deleted) |
| `lockForConfirm(id)` | `status`, `version` and `users.email IS NOT NULL` under `FOR UPDATE OF o` (only the Order row is locked) |
| `markConfirmed(id)` | `UPDATE orders SET status = 'CONFIRMED', version = version + 1`; any row count but 1 is an `IllegalStateException` |
| `insertStatusChange`, `insertOutbox` | the audit row (`PLACED` to `CONFIRMED`) and the `ORDER_CONFIRMED` outbox row |

No statement selects the customer's user id, username or email, the guest password verifier (only its version, Ticket 45), the placement identity or discount internals (D3); the only `UPDATE` writes `status` and `version` (D14). Statement counts are fixed (queue 2, detail 3; confirm adds 4 with an outbox row, 3 without): `StaffOrderPerformanceIT`.

Ticket 45: `header(id)` also selects `guest_credential_version` (only the version; no statement selects the guest password verifier). The detail's statement count is unchanged.

Ticket 37:

- Queue: `PENDING_FILTER` (status `PLACED`/`CONFIRMED`, a flagged line, no rejection, no approval of the current `contents_revision`), sorted oldest first; `PAGE` selects three review inputs (flagged, rejected, approved for the current revision) and builds the item through `ReviewState.of`.
- Detail: `HEADER` carries `contents_revision`; `reviews(orderId)` reads `order_reviews` with the actor's username, oldest first.
- Commands: `lockForReview` (`SELECT status, version, contents_revision ... FOR UPDATE`, no sub-select, D7), then `reviewState(orderId, revision)` in a second statement; `markCancelled`, `bumpVersion`, `insertReview`; `insertStatusChange` takes the from and to status and `insertOutbox` the event type.

Ticket 40:

- `PENDING_FILTER` (the Review queue) adds `READY_FOR_DELIVERY`.
- `HEADER` left-joins the assignee's `users` row and `user_roles` for username, role and account state; eligibility is computed with `DispatchRules.eligible`, so the detail stays header + lines + history + reviews + assignments.
- `ReviewLock` adds `deliveryPersonId` (`LOCK_FOR_REVIEW` selects `delivery_person_user_id`).
- `markReady(id, person)`, `reassign(id, person)` and `markOutForDelivery(id, at)`; the last sets `dispatched_contents_revision = contents_revision` from the locked row itself (D8) and `dispatched_at`. Each must update exactly one row.
- `insertAssignment(...)` writes one `order_assignments` row (version after the change, actor, time, request id).
- `assignments(orderId)` reads the history oldest first with usernames (`null` once a User is deleted).
- `deliveryPeople(limit)`: eligible people (`DELIVERY_PERSON`, `ACTIVE`) by username with a window count taken before the limit.
- `insertOutbox` also writes `ORDER_OUT_FOR_DELIVERY` (from `DeliveryOrderService`).

Ticket 41: updates `markDelivered`, `markFailed`, `markReturned` (status and version + 1) and `markRetry(orderId, person)` (also the assignee), run under the Order lock after the service checks; the dispatched snapshot is never touched. `insertStatusChange` takes a `note` (`CAST(:note AS varchar)`, null except for a failed attempt); the history read selects the note; the staff queue lists `FAILED_DELIVERY` oldest first; `instant(Object)` is package-private for the delivery repository.

Ticket 52:

- `FAILED_MESSAGES_FILTER`: Orders with an `EXISTS` probe for a `FAILED` or `UNKNOWN` delivery with `followed_up_at IS NULL`, through `ix_outbox_events_order` (since `041-delivery-outcomes` `uk_outbox_events_order` is partial and cannot serve a bare `order_id` probe) and `uk_notification_deliveries_event_channel` (no new index); the query is unchanged and needs no occurrence. `count` and `page` take `failedMessages`; the failed list is newest first (`placed_at DESC, id DESC`, D8). The queue item shape is unchanged.

Ticket 42:

- `lockForCollection(orderId)`: `SELECT status, version, dispatched_at … FOR UPDATE` → `CollectionLock(status, version, dispatchedAt)`; the active collection and, with Ticket 39, the payable are read in later statements (`CodCollectionRepository.active`, `payable`). The lock holds no amount (D18); its record text form shows status, version and dispatch time.
- `count`/`page`/`filter` take `collectionDue` after `reviewPending`: `COLLECTION_DUE_FILTER` is `status = 'DELIVERED'` with no active `cod_collections` row (`NOT EXISTS … voided_at IS NULL`), sorted oldest first like the review and Failed queues. With Ticket 52 the signatures are `(status, reviewPending, collectionDue, failedMessages, …)`; the failed-messages list stays newest first. The status parameter is bound only when no boolean filter is set.
- `bumpVersion` is reused by record and void (version + 1, nothing else on the Order).
Ticket 38: `INSERT_STATUS_CHANGE` writes `by_customer`; the nine-argument `insertStatusChange` stays as an overload that passes `FALSE`, so the existing callers do not change, and a ten-argument overload takes the flag (the customer cancel passes `TRUE` with a null actor; the actor is bound as `CAST(:actor AS uuid)` so a null binds). `HISTORY` selects `by_customer`.

Ticket 39:

- `PAGE`, `HEADER` and `LINES` read current figures through [`RevisionSql`](RevisionSql.java.md); `HEADER` also selects `original_total` and `revision_number`, `LINES` returns the line number, current and original quantity and totals.
- New reads: `REVISIONS` (alias `rev` for `order_revisions`, as `RevisionSql`) and `REVISION_CHANGES` (`revisions(orderId)`, always two statements), `REVISION_INPUTS` (`revisionInputs`, the lines, the fee and `revision_number` after the lock; an Order without lines breaks the placement invariant and is an `IllegalStateException`) and `PAYABLE` (`payable`, the current payable after `lockForCollection`).
- New writes: `insertRevision`, `insertRevisionLines` (one multi-row `INSERT`) and `markRevised(orderId, material)` (`revision_number + 1`, `contents_revision + 1` only when material, `version + 1`, one updated row asserted).
- `CollectionLock` is now `(status, version, dispatchedAt)`; `LOCK_FOR_COLLECTION` and (merge with Ticket 35) `LOCK_FOR_REFUND_REVIEW` no longer select `original_total`, so a lock never carries a payable that a revision could have changed. `RevisionInputs` text form is a count only.

Ticket 35:

- `HEADER` also selects `o.customer_user_id` (`Header.customerUserId`, never serialized; the text form shows only status and version).
- `count` and `page` take `refundPending`: `REFUND_PENDING_FILTER` joins the Order's `PENDING_REVIEW` request, and the page is ordered by `rq.requested_at, o.id` (D17). `PAGE`'s second placeholder is now the whole order clause.
- `lockForRefundReview(orderId)`: `FOR UPDATE` with the status, version, dispatch time and customer id (`RefundReviewLock(CollectionLock, customerUserId)`, text form without amount or customer); the payable is read afterwards by `payable` (Ticket 39).

Ticket 36 (A3): `count`/`page` take the `refund` filter as a string. `APPROVED` joins `refund_requests` in state `APPROVED` and orders by `decided_at, id` (oldest approval first, the "Refunds to send" queue); `PENDING` is unchanged. The page keeps Ticket 39's revised payable total. `lockForRefundReview` is reused by the record command.

Ticket 43 (D3, D10, D19): the queue `PAGE` statement selects `cancellationRequested` (Out or Failed and `EXISTS` a request, one more column after `status`); `HEADER` left-joins `cancellation_requests` and the actor's `users` row for the request columns. New statements: `cancellationRequested(orderId)`, `cancellationNoteState(orderId)` (a `NoteState(requestExists, notes)` with the request flag and the note count), `cancellationNotes(orderId)` (oldest first, one statement, read only when the Order has a request), `insertCancellationRequest(...)` and `insertCancellationNote(...)`. Every write is one parameterised insert; the version bump stays `bumpVersion`. Covered by `CancellationRequestIT` and `CancellationRequestPerformanceIT`.

Ticket 48: the five queue filter constants `PENDING_FILTER`, `COLLECTION_DUE_FILTER`, `FAILED_MESSAGES_FILTER`, `REFUND_PENDING_FILTER` and `REFUND_APPROVED_FILTER` are package-private (text unchanged) so [`WorkQueueRepository`](WorkQueueRepository.java.md) concatenates them into its dashboard counts: a dashboard count and its queue tab's `totalItems` use the same predicate by construction. Nothing else in this class changes.
