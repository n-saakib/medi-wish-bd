# `StaffOrderViews.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderViews.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderViews.java)

The Ticket 34 staff projection records, in the JSON key order of contract 4.2 and 4.3; money is a 2-decimal string ([`OrderHistoryViews.money`](OrderHistoryViews.java.md)) and times are ISO-8601 instants.

- `QueuePage(items, page, size, totalItems)` and `QueueItem(id, trackingNumber, placedAt, orderType, status, review, paymentMethod, total)`.
- `OrderDetail(id, trackingNumber, version, orderType, status, review, payment, placedAt, lines, summary, delivery, history)`; `summary` and `delivery` reuse the Ticket 33 `Summary` and `Delivery` records. `OrderLine` adds `genericName` and `requiresReview` to the customer line (review inputs for staff only). `HistoryEntry(status, at, actor)`.
- Derived values (D3, D4): `orderType` `GUEST` or `ACCOUNT` from the guest flag; `review` `PENDING` when any line requires review, else `NOT_REQUIRED`; `payment` is the method with the constant state `NOT_COLLECTED`. `detail` puts the placement (`PLACED`, `placedAt`, actor `null`) before the stored changes. No record holds a customer user id, username, email or saved address.

Covered by `StaffOrderViewsTest` (U-B3).

Ticket 45 adds `guestAccess` as the last `OrderDetail` key: `GuestAccess(credentialVersion)` for a guest Order (the expected version of the regeneration command) and `null` for an account Order. `Header` carries `guestCredentialVersion`. The verifier is never part of any record.

Ticket 37: `QueueItem.of` takes a `ReviewState`; `OrderDetail` gains `reviews` (`ReviewEntry`: `decision`, `contentsRevision`, `at`, `actor`, `reason`; `toString` omits the reason); the detail's `review` is derived by `ReviewState.of` from the lines, the rejection and the approval of the header's `contentsRevision`.

Ticket 40:

- `OrderDetail` adds `deliveryPerson` (`{username, eligible}`, `null` until ready) and `assignments` (`[{deliveryPerson, at, actor}]`, oldest first) after `reviews`, before `guestAccess`. No delivery person's id, mobile or profile (D18).
- `Header` adds the nullable `DeliveryPerson`; `detail(...)` takes the assignment list.
- `DeliveryPersonOption(id, username)` and `DeliveryPeople(items, totalItems)` are the picker answer.

Ticket 41: `HistoryEntry(status, at, actor, note)`; the note is non-null exactly for `FAILED_DELIVERY` entries and is left out of `toString()` (D24). The detail's `deliveryPerson` is shown for the outcome statuses too; `payment.state` stays `NOT_COLLECTED` (Ticket 42 owns collection).

Ticket 42 (C4, D12, D18):

- `Payment(method, state, payable, collected, excess, collections)`: `Payment.of(method, payable, collections)` derives `state` (`NOT_COLLECTED` or `COLLECTED`), `collected` and `excess` from the one entry with `voidedAt == null` through `CodCollectionRules.figures`; money as strings at scale 2. `toString()` holds the method and state only.
- `CollectionEntry(amount, collectedAt, recordedAt, actor, note, voidedAt, voidedBy, voidReason)`, oldest first, voided entries kept; usernames are `null` once a User is deleted. `toString()` holds the collection time and whether it is voided, never the amount, note, reason or usernames.
- `detail(...)` takes the collection list as its sixth argument.
Ticket 38 (plan 4.4, D17): `HistoryEntry` gains `byCustomer` after `note`; it is true only on a self-service `CANCELLED` entry (actor and note null). A staff support `CANCELLED` entry carries the reason in `note`. `toString` still omits the actor and the note.

Ticket 39: the detail adds `revision` (after `version`) and `revisions` (after `history`); `Revision(revision, at, actor, note, changes)` and `Change(line, from, to)` (staff only; the text form of a revision holds neither note nor actor, and that of a change only its line number, no quantity). `OrderLine` adds `line`, `originalQuantity` and `originalLineTotal`; `Header` adds `revision`; `detail(...)` takes the revisions. The summary carries `originalTotal`, and `payment.payable` still equals `summary.total` (the current payable).

Ticket 35 (A7):

- `Payment` gains `refunded`, `openRefund`, `refundable` (section 5.2, scale-2 strings), `minApproval` (the approval floor while a request is pending, else null), `ownOrder` and `refunds` (twelve keys in that order). `Payment.of` passes the excess-opened supplier to `RefundRules.floor`, which calls it only for a pending `CUSTOMER` request with an excess.
- `RefundEntry`: one request, oldest first; the decider's username; text form without amounts or reasons.
- `Header` gains `customerUserId` (not serialized); `detail` takes the refund list, the supplier and the viewer.

Ticket 36 (A5): `RefundEntry` gains `refund {amount, refundedOn, reference, note, recordedBy, recordedAt}` last, non-null exactly for `COMPLETED` entries (its text form is `RefundRecord[]`). In `Payment`, `refunded` is the sum of the entries' Refund amounts (`R`) and the excess check uses the unreturned excess [D12]; `minApproval` is non-null exactly while an entry is open: a pending request gives the OD23 floor, an `APPROVED` one gives the record floor, whichever source opened it.

Ticket 43 (D5, D10, D16): `QueueItem` gains `cancellationRequested` (after `status`; true for an Out or Failed Order with a request). `OrderDetail` gains `cancellationRequest` (after `assignments`, before `guestAccess`), `null` when there is none. `CancellationRequest(reason, note, at, actor, outcome, notes)` is built by `of(reason, note, at, actor, status)`, which derives `outcome` from the Order status through `CancellationRules.requestOutcome` (`null` while open, else `DELIVERED` or `RETURNED`); `withNotes` carries the coordination notes, oldest first. `CoordinationNoteEntry(note, at, actor)` holds one note. `Header` gains the trailing `cancellationRequest` and `withNotes`. The text forms of the request and the note entry never include a note. Covered by `StaffOrderViewsTest`.
