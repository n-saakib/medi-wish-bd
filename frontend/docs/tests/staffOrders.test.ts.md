# `tests/staffOrders.test.ts`

Source: [`tests/staffOrders.test.ts`](../../tests/staffOrders.test.ts)

## Purpose

Ticket 34 U-F1: unit coverage of the [staff Order boundary](../src/lib/staffOrders.ts.md) with `apiRoutes`, `staffOrderBody`/`staffOrderItem` and a recording `authenticatedFetch`.

- Requests: the queue query is `?status=PLACED|CONFIRMED&page=N`, or `?page=N` for All; only contract keys are kept; another page number, a count mismatch and a Confirmed item on the Placed tab are `INVALID_RESPONSE`. Details are read by id; a `404` is `notFound` with its body read; a malformed id is `notFound` with no request; details for another id are refused. Confirm is a `POST` with `Content-Type: application/json` and body exactly `{"version":0}`; `409`, `404` and `403` keep only code and status. A 50-line detail of maximum-length 3-byte names (over 64 KiB) is accepted and a body over 128 KiB refused.
- Projections: a Confirmed, review-pending guest Order with a null generic name and a deleted actor is accepted. Queue pages and details are refused for extra or missing keys, unknown type/status/review/payment, bad money, a negative version, a collected payment, no lines, a non-boolean review flag, an over-long generic name or actor, quantity 100, no history, a history not starting with Placed, 51 history entries and an extra delivery key.
Ticket 45: the shared fixture carries `guestAccess` (`null` for the account Order, `{credentialVersion: 1}` for the guest case); the file also imports `projectGuestPasswordResult` and `regenerateGuestPassword`.

**Ticket 37 (U-F1).** Accepted and refused `reviews`, queue items in every review state, the Review tab query and item check, approve and reject bodies and error codes, the reason rules (`javaStrip`, `rejectionReasonProblem` at 500/501 units, emoji, no-break space, tab, lone high and low surrogates refused as `control`), and the timeline merge order; a detail is refused when a stored reason has a control character or `review` disagrees with its decisions and status (`REJECTED` not Cancelled, without a rejection or not last; `APPROVED` without an approval; `NOT_REQUIRED` with a decision). Unknown-value fixtures now use `SHIPPED` and `ON_HOLD`.

## Ticket 40

Dispatch client (U-F1): Ready tab query; the picker list read and its refused shapes (extra keys, upper-case id, empty username, wrong counts, over 200; a full 200-person list above the default 16 KiB bound is read); ready and assignment bodies of exactly `{version, deliveryPersonId}`; refusal codes; accepted and refused `deliveryPerson`/`assignments`; the merged timeline with the first assignee on the Ready line; brand chips.

## Ticket 41 (U-F4)

History `note` kept for Failed delivery and refused elsewhere or when missing; limits of 200 history entries, 50 reviews and a 512 KiB body (a 100-note detail over 128 KiB loads); the assignee rules; the Failed tab query; chip classes; retry, returned and failed bodies, refusal codes with no retry, and an answer for another Order. The reason rule tests moved to [`noteText.test.ts`](noteText.test.ts.md).

## Ticket 52

`loadStaffOrderPage` reads `?messages=FAILED&page=` for `MESSAGES`, accepts a Failed messages page of Orders in any status and still refuses a count that disagrees with the items.

## Ticket 42

U-F1 additions: the widened payment (not collected, collected, shortfall, excess, voided entries, deleted users), 22 refused payments (key sets, inconsistent state, collected or excess, payable, entry fields), the Cash to record request `?collection=DUE` and its Delivered-only rule, exact record and void bodies with no retry of a refusal, and the amount and note helpers (`collectionAmountMinor`, which refuses surrounding spaces, `collectionNoteProblem`, `moneyMinor`, `minorMoney`).
## Ticket 38

Adds the staff cancellation units (U-F5): `byCustomer` and the staff reason kept only on a `CANCELLED` entry, the refused shapes, and `cancelStaffOrder` (`{version, reason}`, never retried, another Order's answer refused). History fixtures carry `byCustomer: false`.

After the merge of Tickets 38 and 42, the Ticket 42 block's `entryAt` history entries also carry `byCustomer: false`.


## Ticket 39

Revisions (U-F1): `reviseStaffOrder` sends only `{version, changes, note}`; revision 1 reads with no entries; reduced and removed lines read; refused shapes (counts that disagree, quantities above the original, duplicate line numbers, bad entries, a payable that is not the total, 21 revisions above the cap); 20 revisions (revision 21) read; the timeline merges revisions. The 50-line size test numbers its lines.

## Ticket 35

U-F1 for the refund client: the widened `payment` fixtures; a pending, approved, rejected and withdrawn entry accepted; about thirty refusals (extra or missing keys, two open requests, wrong `openRefund` or `refundable`, a missing or out-of-range `minApproval`, entry fields that disagree with the state or source, bad ids, reasons and deciders); a deleted decider; `refundAmountProblem`; the `?refund=PENDING` query for any status; the exact review bodies; no retry on a `409`; and a refused answer for another Order or with an unreadable `payment`.

Merge with Ticket 38 (2026-12-13): the Ticket 35 block's `entryAt` history entries also carry `byCustomer: false`.

## Ticket 36

U-F2 for A5: a `COMPLETED` entry with its record (exact keys, recorder null, note), the refusals (missing or misplaced `refund`, amounts, dates (including month 13 and day 00), references, notes, instants, `refunded` not the sum or above `collected`, wrong approved floor), the D12 floor lowered by what was returned, `refundRecordProblem`, `referenceProblem` (including U+2028/U+2029, surrogates and 100 versus 101 UTF-16 units), the `?refund=APPROVED` query and its trust in the server, and `recordRefund` (the five-key body, no retry on any refusal, another Order's answer and an unreadable payment refused).

## Ticket 43

U-F1 (`Cancellation request client`): exact `cancellationRequest`, note-entry and queue keys; status and outcome consistency refusals; the 20-note cap; `recordCancellationRequest` and `addCoordinationNote` bodies and no retry; the timeline is unchanged.

## Ticket 48

U-F4: `staffOrderFilterParam` maps the Dashboard's `tab` value to a filter: each of the ten filters passes unchanged; undefined, empty, unknown, `OUT_FOR_DELIVERY`, lower-case, mixed-case, spaced, suffixed and repeated (array) values fall back to Placed. Red until the function exists.
