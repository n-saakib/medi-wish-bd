# `src/lib/staffOrders.ts`

Source: [`src/lib/staffOrders.ts`](../../../src/lib/staffOrders.ts)

## Purpose

The Ticket 34 staff Order API boundary (plan §4): the queue, one Order's details and Confirm order, through the session's `authenticatedFetch` (Bearer; a `401` stays the session's expiry). Responses are untrusted and projected strictly; nothing here logs or stores a body or an id.

## Interface

- Types `StaffOrderFilter` (`PLACED` | `CONFIRMED` | `ALL`), `OrderType`, `ReviewState`, `StaffOrderItem`, `StaffOrderPage`, `StaffOrderLine`, `StaffOrderEvent` (`status`, `at`, `actor` — a staff username, or null for the placement and a deleted actor), `StaffOrderDetail` and `StaffOrderDetailResult` = `found{order}` | `notFound`.
- `loadStaffOrderPage(session, filter, page)` — `GET /api/staff/orders?status={status}&page={page}`, with no `status` key for `ALL`. A page answer for another page number, an item count other than `min(size, max(0, totalItems − page × size))`, or (on a status tab) an item of another status is `INVALID_RESPONSE`.
- `loadStaffOrderDetail(session, orderId)` — a malformed id is `notFound` without a request (`isOrderId` of [`orders.ts`](orders.ts.md)); otherwise `GET /api/staff/orders/{orderId}`. `404` is `notFound` after its body is read through `boundedError`; details for another id are `INVALID_RESPONSE`; other failures keep only code and status. The success body may be up to 128 KiB: fifty lines with maximum-length 3-byte UTF-8 names, generic names and sale units reach about 74 KB.
- `confirmStaffOrder(session, orderId, version)` — `POST /api/staff/orders/{orderId}/confirm` with `Content-Type: application/json` and exactly `{"version": n}`; the `200` answer is read as a detail of that Order. Refusals keep only code and status (every refused confirm is `409 STALE_UPDATE`, plan D7). Never retried: a lost answer may have committed.
- `projectStaffOrderPage(body)` — exact page and item keys; at most `size` items; a lower-case UUID, a Tracking Number, an instant, `GUEST`/`ACCOUNT`, `PLACED`/`CONFIRMED`, `PENDING`/`NOT_REQUIRED`, `paymentMethod` `COD` and a 2-decimal total.
- `projectStaffOrderDetail(body)` — exact keys at every level; a non-negative `version`; payment exactly `{method: COD, state: NOT_COLLECTED}`; 1–50 lines (name ≤ 160, generic name null or ≤ 200, Sale Unit ≤ 80, quantity 1–99, money, boolean `requiresReview`; Ticket 39 widens the line and summary keys, see below); the summary through `projectSummary` and the delivery snapshot through `projectDelivery`; 1–50 history entries (exact keys, known status, instant, actor null or ≤ 50) starting with `PLACED`. No customer profile field is accepted.

## Ticket 35

`StaffOrderFilter` gains `REFUNDS`: the queue request is `?refund=PENDING&page=n` and `onTab` accepts any status, because the list carries no refund state and the client trusts the filter (as for failed messages).

`StaffPayment` now has twelve keys in the order `method, state, payable, collected, excess, collections, refunded, openRefund, refundable, minApproval, ownOrder, refunds`. `projectRefundEntry` checks one `RefundEntry` (A7: ten keys; `CUSTOMER` entries carry a reason and `COLLECTION_EXCESS` ones none; `APPROVED` exactly when `approvedAmount` is set; a decision reason for `APPROVED` and `REJECTED`; `decidedAt` set exactly when not pending and no decider while pending; `WITHDRAWN` only for excess cash). `projectRefunds` checks the list in BigInt minor units: at most one open entry, `openRefund` and `refundable` equal the section 5.2 values for `collected` and `refunded`, `minApproval` null exactly when nothing is pending and otherwise one paisa, or the excess for a pending customer request, within the cap, and `ownOrder` a boolean. Completed refunds are not bounded against `collected` (Ticket 36 defines that).

`refundAmountProblem(amount, floor, cap)` returns `invalid`, `belowFloor`, `aboveCap` or null for a typed approval, and `reviewRefund(session, orderId, version, decision)` posts exactly `{version, outcome, amount?, reason}` to `/refund/review` and reads the detail like every staff command. It is never retried: a lost answer is settled by rereading (A9, `RefundSection`).

## Verification

[`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (U-F1).

## Ticket 45 additions

- `StaffOrderDetail.guestAccess` is `{credentialVersion}` for a guest Order and `null` for an account Order; `projectStaffOrderDetail` accepts exactly that (an extra key, a version below 1 or above 2^31-1, a missing key or the wrong kind for the Order type is refused). The key list now ends with `guestAccess`.
- `projectGuestPasswordResult(body)` accepts exactly `commandId, outcome, recordedAt, credentialVersion, password, replayed`: a UUID, a known outcome, an instant, a valid version and a boolean. The password must be in the generated display form for a fresh `VERIFIED` answer and `null` for a replay and a `NOT_VERIFIED` answer.
- `regenerateGuestPassword(session, orderId, command)` posts `POST /api/staff/orders/{orderId}/guest-password` with exactly the five command keys and resolves the projected answer; a status other than `200` throws the bounded error, and an invalid answer or another command id is an `INVALID_RESPONSE`. It never retries: the caller resends the same command after an uncertain failure, which the server replays without the password.

## Ticket 37 additions

- Types: `StaffOrderFilter` adds `REVIEW` (queue order Placed, Review, Confirmed, All); `ReviewState` is `NOT_REQUIRED | PENDING | APPROVED | REJECTED`; `ReviewDecision`, `StaffOrderReview` `{decision, contentsRevision, at, actor, reason}` and `StaffOrderTimelineEntry`. Statuses come from [`orders.ts`](orders.ts.md) and include `CANCELLED`.
- `loadStaffOrderPage(session, 'REVIEW', page)` sends `?review=PENDING&page=…`; each Review item must be pending and not Cancelled, or the page is an `INVALID_RESPONSE`.
- `projectStaffOrderDetail` requires `reviews` (at most 50 entries of exactly the five keys: a known decision, a valid revision, an instant, an actor of at most 50 characters, `reason` `null` for an approval and, for a rejection, a string `rejectionReasonProblem` accepts), and a `review` that agrees with them (D2): `NOT_REQUIRED` with no decision, `APPROVED` with an approval, `REJECTED` only on a Cancelled Order whose last decision is the rejection.
- `approveStaffOrder(session, id, version)` posts `…/approve` with `{version}`; `rejectStaffOrder(session, id, version, reason)` posts `…/reject` with `{version, reason}`. Both resolve the projected detail, never retry, and throw the bounded error otherwise.
- Reason rules (D10): `javaStrip` removes the characters Java's `String.strip()` removes; `rejectionReasonProblem(reason)` returns `required` (empty after strip), `tooLong` (over `rejectionReasonMaxLength` = 500 units after strip) or `control` (an ISO control other than line feed, or an unpaired surrogate, which the server also refuses), else `null`. `reviewAgrees` carries a comment that Ticket 39 must revisit its "`NOT_REQUIRED` has no decision" check.
- `staffOrderTimeline(order)` merges review decisions and status history by time (microsecond precision); on an equal time the decision comes first, so a rejection precedes its cancellation. `statusChipClass` (Confirmed info, Cancelled danger) and `reviewChipClass` (pending warn, approved success, rejected danger) give the chip styles shared by the staff views.

## Ticket 40 additions

- `StaffOrderFilter` gains `READY_FOR_DELIVERY` (the **Ready** tab, `?status=READY_FOR_DELIVERY`); `OUT_FOR_DELIVERY` has no tab.
- The detail projection requires `deliveryPerson` (`null` or exactly `{username, eligible}`) and `assignments` (at most 200 entries of exactly `{deliveryPerson|null, at, actor|null}`, oldest first). `deliveryPerson` must be null with no assignments and must be set once Ready or Out for delivery.
- `staffOrderTimeline` merges reviews, status changes and assignments by time (ties: review, status, assignment). The `READY_FOR_DELIVERY` line carries the first assignee as `deliveryPerson` (null for a deleted user); each later assignment is an `assignment` line.
- `statusChipClass` gives `chip chip-brand` to Ready and Out for delivery.
- `projectDeliveryPeople` and `loadDeliveryPeople` read `GET /api/staff/delivery-people` (exact keys, at most 200 people, lower-case ids, a count that equals the items under the cap). The read is bounded at 64 KiB, enough for 200 people with 50-character 3-byte usernames, not the default 16 KiB.
- `markReadyForDelivery` and `changeDeliveryPerson` post exactly `{version, deliveryPersonId}` to `…/ready` and `…/assignment` and read the detail answer. Neither retries.

Verified by [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (Dispatch client, Ticket 40 U-F1).

## Ticket 41

- The reason rules moved to [`noteText.ts`](noteText.ts.md): `javaStrip`, `noteProblem` (was `rejectionReasonProblem`) and `noteMaxLength` (was `rejectionReasonMaxLength`). Mentions of `rejectionReasonProblem` above mean `noteProblem`.
- `StaffOrderFilter` gains `FAILED_DELIVERY` (the Failed delivery tab query). Statuses `FAILED_DELIVERY`, `DELIVERED` and `RETURNED` are accepted; `deliveryPerson` is non-null for Ready, Out, Failed, Delivered and Returned Orders.
- Each History entry has the keys `status, at, actor, note`; `note` is a string [`noteProblem`](noteText.ts.md) accepts exactly when the status is `FAILED_DELIVERY`, else `null`. Limits: 200 history entries, 50 review entries, a 512 KiB detail body (notes can add up to 100 KiB).
- `statusChipClass`: Delivered `chip chip-success`; Failed delivery and Cancelled `chip chip-danger`; Returned plain `chip`; Ready and Out brand.
- `arrangeRetry(session, orderId, version, deliveryPersonId)` posts exactly `{version, deliveryPersonId}` to `…/retry`; `recordReturn(session, orderId, version)` posts `{version}` to `…/returned`; `recordFailedAttempt(session, orderId, version, note)` posts `{version, note}` to `…/failed`. Each reads the detail answer and none retries.

Verified by [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (U-F4).

## Ticket 52 additions

- `StaffOrderFilter` gains `MESSAGES` (the **Failed messages** tab). `loadStaffOrderPage(…, 'MESSAGES', page)` reads `?messages=FAILED&page={page}`. The list item carries no message state, so `onTab` accepts every item of a `MESSAGES` page (as for `ALL`); the page and item-count checks still apply. The server decides which Orders have a message to follow up.

Verified by [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md).

## Ticket 42

- `StaffOrderFilter` gains `CASH_TO_RECORD` (before Ticket 52's `MESSAGES`): `loadStaffOrderPage` requests `?collection=DUE&page={page}`, and every item must be `DELIVERED` (`onTab`).
- `StaffOrderDetail.payment` is `StaffPayment` (C4): `method`, `state`, `payable`, `collected`, `excess`, `collections[]` of `CollectionEntry` (`amount`, `collectedAt`, `recordedAt`, `actor`, `note`, `voidedAt`, `voidedBy`, `voidReason`). `projectPayment` refuses extra or missing keys, more than one active entry, a `state`, `collected` or `excess` that disagrees with the active entry (compared in BigInt minor units), a `payable` other than `summary.total` (checked in `projectStaffOrderDetail`; Ticket 39, when the payable may differ from the Order total, must relax this check), a zero amount, an unbounded actor and a note or void reason that breaks the shared note rule; void fields must go together.
- `recordCollection` posts exactly `{version, amount, collectedAt, note}` to `…/collection` and `voidCollection` exactly `{version, reason}` to `…/collection/void`; both read the detail through `readDetail` and are never retried.
- Pure helpers: `moneyMinor` and `minorMoney` (BigInt minor units), `collectionAmountMinor` (amount pattern `(0|[1-9][0-9]{0,10})(\.[0-9]{1,2})?`, above zero, no trimming: surrounding spaces are refused as the server refuses them, D5) and `collectionNoteProblem(amount, payable, note)` (OD5: an empty note is accepted for an equal or invalid amount and is `required` for a differing one; other notes follow `noteProblem`).

Verified by [`tests/staffOrders.test.ts`](../../../tests/staffOrders.test.ts) (Ticket 42 U-F1).
## Ticket 38

History entries (`StaffOrderEvent`) gain `byCustomer` (exact keys `status, at, actor, note, byCustomer`): true only on a self-service `CANCELLED` entry, which then has no actor and no note. A `note` is now a valid string on a `FAILED_DELIVERY` entry (Ticket 41) and on a staff `CANCELLED` entry (the cancellation reason), null on every other entry (a Ticket 37 rejection's `CANCELLED` stays null). `cancelStaffOrder(session, orderId, version, reason)` is `POST /api/staff/orders/{orderId}/cancel` with exactly `{"version": n, "reason": "…"}` and answers the Cancelled detail (every refusal is `409 STALE_UPDATE`, a bad reason `400`); never retried here. Verified in [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md).


## Ticket 39

`StaffOrderDetail` gains `revision` (1 to 21) and `revisions` (exactly `revision - 1` entries `{revision, at, actor, note, changes[{line, from, to}]}` numbered from 2); each line gains `line` (unique, 1 to 50), `originalQuantity` and `originalLineTotal`; `summary` is a `RevisedSummary`; `payment.payable` still equals `summary.total`. `staffOrderTimeline` merges revisions into History (`kind: 'revision'`, after the other entries of the same time) and `maxRevisions` is 20. `reviseStaffOrder(session, orderId, version, changes, note)` is `POST /api/staff/orders/{orderId}/revise` with exactly `{"version": n, "changes": [{"line": n, "quantity": n}], "note": "…"}` and answers the revised detail; never retried here. `reviewAgrees` keeps its rule because a revision of a flagged line returns the review to Pending on the server (D9). Verified in [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md).

Merge with Ticket 38 (2026-12-13): `cancelStaffOrder` and the Ticket 35 refund client (`refundAmountProblem`, `RefundDecision`, `reviewRefund`) are both kept.

## Ticket 36

The refund half of the staff payment (A5) now carries recorded Refunds:

- `StaffOrderFilter` gains `REFUNDS_TO_SEND` (the tab "Refunds to send"): the queue request is `?refund=APPROVED&page=n`, and `onTab` trusts the server for it as it does for Refunds.
- `RefundEntryState` gains `COMPLETED`; `RefundEntry` gains `refund: RefundRecord | null` as its eleventh key, non-null exactly when `COMPLETED`. `RefundRecord` is exactly `{amount, refundedOn, reference, note, recordedBy, recordedAt}` (`projectRefundRecord`): amount above zero (and at most the approval), a calendar date (`isCalendarDate` of [`discounts.ts`](discounts.ts.md)) no later than the Dhaka date of `recordedAt`, a reference that passes `referenceProblem`, a note null or a valid reason, a recorder null (deleted user) or at most 50 units, an instant. `approvedAmount` and `decisionReason` are set for `COMPLETED` as for `APPROVED`.
- `projectRefunds` requires `refunded` to equal the sum of the record amounts (and be at most `collected`), `minApproval` null exactly when nothing is open, and, with the unreturned excess U = `max(0, excess - refunded)`, for an `APPROVED` entry exactly `max(0.01, min(U, approvedAmount))` (D12); the pending rule uses U in place of the excess.
- `referenceProblem(text)` judges a reference after Java `strip()`: `required` (blank), `tooLong` (over `referenceMaxLength` = 100 UTF-16 units) or `control` (any control character, U+2028 or U+2029 line/paragraph separator, or unpaired surrogate; notes still accept the separators). `refundRecordProblem(amount, floor, approved, note)` is `refundAmountProblem` with `minApproval` as the floor and the approval as the cap, plus `noteRequired` when the amount is below the approval and the note is blank (D5).
- `recordRefund(session, orderId, version, record)` posts exactly `{version, amount, refundedOn, reference, note}` to `/refund/record` and reads the detail like every staff command. It is never retried: a lost answer is settled by rereading (A8, [`RefundSection`](../staffOrders/RefundSection.tsx.md)).

Verified by [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) and [`tests/refundContract.test.ts`](../../tests/refundContract.test.ts.md).

## Ticket 43

Plan section 4 (C12). `StaffOrderItem` gains `cancellationRequested` (a boolean right after `status`, true only for Out for delivery or Failed delivery). `StaffOrderDetail` gains `cancellationRequest` (after `assignments`, before `guestAccess`): null, or exactly `{reason, note, at, actor, outcome, notes}` with a known `CancellationReason` (`CUSTOMER_REQUEST` or `STORE_CAUSED`), a note that passes the shared note rule, an instant, a bounded actor or null, `outcome` equal to the status-derived value (null while Out or Failed, `"DELIVERED"` on Delivered, `"RETURNED"` on Returned) and at most `maxCoordinationNotes` (20) entries `{note, at, actor}`; any other status refuses the detail. `recordCancellationRequest` sends `POST .../cancellation-request` with only `{version, reason, note}` and `addCoordinationNote` sends `POST .../cancellation-request/notes` with only `{version, note}`; both read the detail through `readDetail` and are never retried. `staffOrderTimeline` is unchanged: a request is not a History entry. Verified by [`staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (U-F1) and [`cancellationRequestContract.test.ts`](../../tests/cancellationRequestContract.test.ts.md) (U-F7).

## Ticket 48

`staffOrderFilterParam(value)` (plan D16) returns the queue tab a `/staff/orders?tab=` address names: the value only when it is exactly one upper-case filter name (the ten `StaffOrderFilter` values); an array (a repeated parameter), an unknown, lower-case or empty value, or no value is `PLACED`. The Orders page passes it to [`StaffOrderList`](../staffOrders/StaffOrderList.tsx.md) as `initialFilter`. Verified by [`staffOrders.test.ts`](../../tests/staffOrders.test.ts.md) (U-F4).
