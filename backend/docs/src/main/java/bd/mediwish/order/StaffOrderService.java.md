# `StaffOrderService.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderService.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderService.java)

Ticket 34 staff reads and the confirm transition over [`StaffOrderRepository`](StaffOrderRepository.java.md) and the application `Clock`.

- `queue(status, page)`: one `readOnly`, `REPEATABLE_READ` transaction; the count, then one page of `PAGE_SIZE = 20` with a `long` offset. At or past the count the page query is skipped and the answer is `items: []` with the real `totalItems`.
- `detail(orderId)`: one read-only transaction; the header (absent is `OrderNotFoundException`, and nothing else is read), then the lines and the status history.
- `confirm(orderId, version, actorId)`: one `READ_COMMITTED` transaction (D6). It locks the Order row (`FOR UPDATE OF o`) with the customer's email-presence flag: absent is `404`; a version other than the stored one, or an Order no longer `PLACED`, is `StaleUpdateException` (`409 STALE_UPDATE`, D7) with nothing written. Otherwise it sets `CONFIRMED` and `version + 1`, inserts one `order_status_changes` row (actor, the version after the change, the clock's instant truncated to microseconds, the MDC `requestId`) and, only when the customer has an email, one `ORDER_CONFIRMED` outbox row at the same instant; then it re-reads the detail. A competing confirm waits on the row lock and then sees the new version (`409`). Any failure rolls every write back.

Covered by `StaffOrderServiceTest` (U-B2) and `StaffOrderIT`.

Ticket 37:

- `queue(status, reviewPending, page)` passes the review filter through.
- `approve(orderId, version, actorId)` and `reject(orderId, version, reason, actorId)`: one `READ_COMMITTED` transaction each. Lock the row (absent `404`); a version mismatch or a status other than `PLACED`/`CONFIRMED` is `409 STALE_UPDATE`; then read the review inputs, and anything but `PENDING` is `409` (D5); nothing is written on a refusal. Approve bumps `version` and inserts the `APPROVED` row for the locked `contents_revision` (no outbox row). Reject sets `CANCELLED` and `version + 1`, inserts the `REJECTED` row with the reason, a status change from the locked status to `CANCELLED` and an `ORDER_REJECTED` outbox row, all at one instant (D8). Both re-read the detail.
- `confirm` now names its transition and event type explicitly; behaviour unchanged.

Covered by `StaffOrderServiceTest` (U-B3) and the `ManualReview*IT` classes.

Ticket 40:

- The constructor takes `UserRepository`. `REVIEWABLE` adds `READY_FOR_DELIVERY`, so approve and reject also work while Ready (D6); a rejection while Ready moves `READY_FOR_DELIVERY -> CANCELLED` and keeps the assignee.
- `ready(orderId, version, deliveryPersonId, actorId)`: one `READ_COMMITTED` transaction. Lock order `orders` then `users`: `lockForReview` (absent `404`), then `DispatchRules.ready` refuses a wrong version or a non-`CONFIRMED` status with `409` before the target is read, so a stale request never waits on a `users` row; only then `findByIdForShare(target)` refuses an ineligible/unknown target with `409`. Nothing is written on any refusal. Otherwise `markReady`, one `order_assignments` row and one `CONFIRMED -> READY_FOR_DELIVERY` status change at one instant with the MDC `requestId`; no outbox row (OD6) and no review check. Re-reads the detail.
- `reassign(...)`: the same shape and check order for a Ready Order with another eligible person (also the repair after the assignee became ineligible); the version bump and one assignment row, no status change, no notice.
- `deliveryPeople()`: read-only; at most `DELIVERY_PEOPLE_LIMIT = 200`.
- `read` adds the assignments, so the detail costs five statements.

Covered by `StaffOrderServiceTest` and the `Dispatch*IT` classes.

Ticket 41 `retry`, `returned` and `recordFailed` lock the Order and check status and version first (`retry` with `DispatchRules.fromFailed`, `returned` with `DispatchRules.returned` since Ticket 43, `recordFailed` with `staffFailed`); only then (retry: the target; staff failed: the assignee) read the User `FOR SHARE` and refuse an ineligible target or an eligible assignee. A retry to another person writes one assignment row; each command writes one status row and one outbox row (`ORDER_OUT_FOR_DELIVERY`, `ORDER_RETURNED`, `ORDER_DELIVERY_FAILED`) at one instant; refusals are `409` with nothing written.

Ticket 52:

- `queue(status, reviewPending, failedMessages, page)` passes the failed-messages filter to the count and page in the same `REPEATABLE_READ` snapshot; past the end still skips the page query.

Ticket 42 (C7):

- The constructor takes `CodCollectionRepository`; `queue(status, reviewPending, collectionDue, failedMessages, page)` passes the Cash to record filter (Ticket 52's flag follows it).
- `recordCollection(orderId, version, amount, collectedAt, note, actor)`: lock (`lockForCollection`, `404` when absent), read the active collection in a later statement, `CodCollectionRules.record` (`409` unless Delivered, at the version, with nothing active), take one `now` truncated to microseconds, then `timeAllowed` (pickup minute ≤ time ≤ now) and `noteAllowed` (note required when the amount differs from the payable total, OD5) → `400 INVALID_REQUEST`. Only then bump the version and insert one `cod_collections` row (version + 1, actor, `recorded_at = now`, request id). No status change, outbox row, stock or money table is touched.
- `voidCollection(orderId, version, reason, actor)`: lock, active read, `voidable` (`409` unless at the version with an active collection), one `now`, version bump, then the void columns on the active row (`void_order_version = version + 1`).
- `read` adds the collection list, so the detail costs six statements; the payment figures come from the summary total and the active entry.

Covered by `StaffOrderServiceTest`, `CodCollectionRulesTest` and the `CodCollection*IT` classes.
Ticket 38 `cancel(orderId, version, reason, actorId)` (plan D4, D10, D11): one `READ_COMMITTED` transaction. A null or blank reason throws the bounded `InvalidRequestException` (`400`) before any read (the controller already refuses it with `400`; the database allows a null note on `CANCELLED`). `lockForReview` (absent `404`), then `CancellationRules.support` refuses a wrong version or a status other than Placed, Confirmed or Ready with `409`; the cutoff is never read. Otherwise `markCancelled`, one status change with the actor and the reason as `note`, and one `ORDER_CANCELLED` outbox row at one instant; the assignee of a Ready Order stays (D15). Re-reads the staff detail. The reason is never logged.

Ticket 39:

- `revise(orderId, request, actorId)`: one `READ_COMMITTED` transaction. `lockForReview` (absent `404`), `CancellationRules.support` (a wrong version or a status outside Placed, Confirmed and Ready is `409`), one `now`, `revisionInputs` in a later statement, the cap (`revision_number >= 21` is `409`), then `RevisionRules.apply` (unknown line, quantity not lower, repeated line and an all-zero result are `400`). Only then `insertRevision`, `insertRevisionLines`, `markRevised(material)` and one `ORDER_REVISED` outbox row at one instant with the request id. No status change; the stored `order_lines` and the Order's money columns are never written. Re-reads the detail.
- `recordCollection` reads the payable with `orders.payable(orderId)` right after the stale check (the lock no longer carries it) and passes it to `CodCollectionRules.noteAllowed`.
- `read` adds `orders.revisions(orderId)`; the detail costs eight statements (a missing Order skips seven).

Covered by `StaffOrderServiceTest`, `OrderRevisionIT` and `OrderRevisionConcurrencyIT`.

Ticket 35:

- The constructor takes `RefundRequestRepository`. `detail(orderId, actorId)` and every command re-read through `read(orderId, actorId)`, which adds the refund list (one statement) and passes `ownOrder`; the D14 excess check runs only for a pending `CUSTOMER` request with an active excess.
- `recordCollection`: after the insert, an excess above the payable total (the revised payable of Ticket 39, read after the lock) opens a pending `COLLECTION_EXCESS` request at the new version (no outbox row) unless a request is already open.
- `voidCollection`: after the voidable check, an approved open request refuses with `400 INVALID_REQUEST`, nothing written; otherwise the bump, then a pending `COLLECTION_EXCESS` request is withdrawn by the voider; a pending `CUSTOMER` request stays pending (OD17).
- `reviewRefund(orderId, review, actorId)`: one `READ_COMMITTED` transaction. Lock (`404`), the actor's own Order (`OwnOrderRefundReviewException`, before the version check), version (`409`), a pending request (`409`), then for an approval the bounds `floor <= amount <= C − R` (`400`; the floor is the excess for a `CUSTOMER` request with no excess request opened for the active collection [OD23], otherwise 0.01; `RefundRules.floor` with the excess check as a supplier, the same computation as the view's `minApproval`). The excess and the cap are measured against the revised payable (`orders.payable(orderId)`, one extra statement after the lock; merge with Ticket 39). Approve writes the decision, the bump and one `REFUND_APPROVED` intent; reject writes the decision, the bump and one `REFUND_REJECTED` intent, then opens the deferred excess request when the active collection has an excess and none was opened for it (OD21). All at one instant.

Merge with Ticket 38 (2026-12-13): Ticket 38's `cancel` re-reads the detail through `read(orderId, actorId)`, so its answer carries the refund list and `ownOrder` like every other command.

Ticket 36 `recordRefund` (`READ_COMMITTED`, one transaction): Order row lock (`404`) -> the actor's own Order (`403`, wrong-role body) -> version (`409`) -> an `APPROVED` request (`409`) -> the active collection (none: `IllegalStateException`, a fault, before any date check) -> `R` and the excess -> floor/amount/note and the D7 date (`400`) -> the D6 sum backstop `R + amount <= collection` (fault) -> insert Refund, complete the request, bump `orders.version`, one `REFUND_COMPLETED` outbox row, all at one microsecond instant [D15]; then the refreshed detail. The unrecorded rest of the approval closes with the request. Review, reject and void now read the real `R`: the approve cap is C - R, the floor and the reject's deferred excess use the unreturned excess [D12], and a void is `400` once `R > 0` [D13]. Extra reads: approve one `completedSum`, reject one only when the raw excess is positive, void one.

Merge with Ticket 39 (2026-12-14): `recordRefund` reads the payable with `orders.payable(orderId)` after the lock and the Refund sum (the refund-review lock no longer selects `original_total`), so the collection excess and the record floor follow the revised payable; the record prepares one more statement.

Ticket 43 (D3, D4, D7, D10, D19), all in one `READ_COMMITTED` transaction each, after `lockForReview` (`404`):

- `recordCancellationRequest(orderId, request, actorId)`: read whether a request exists (a later statement), `CancellationRules.request` (`409 STALE_UPDATE` for any other status, a stale version or a second request), the clock, one `insertCancellationRequest` at `version + 1`, `bumpVersion`, then the re-read. It writes no status, status change, outbox row, money, line, review or assignment.
- `addCoordinationNote(orderId, note, actorId)`: read the request state and note count, `CancellationRules.note` (`409` with no request, a settled Order, 20 notes or a stale version), one `insertCancellationNote`, `bumpVersion`, re-read.
- `returned`: for an Out Order it reads `cancellationRequested` (only then) and applies `DispatchRules.returned`; the status change is written from the locked status (`OUT_FOR_DELIVERY` or `FAILED_DELIVERY`) with one `ORDER_RETURNED` outbox row as before. No collection or refund is touched.
- `read` adds the notes (one extra statement) only for an Order that has a request.

Covered by `StaffOrderServiceTest` and `CancellationRequestIT`.
