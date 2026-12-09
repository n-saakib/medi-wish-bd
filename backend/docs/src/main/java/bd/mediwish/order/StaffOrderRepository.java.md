# `StaffOrderRepository.java`

Source: [`src/main/java/bd/mediwish/order/StaffOrderRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/StaffOrderRepository.java)

Ticket 34 native SQL through the `EntityManager`, in the caller's transaction.

| Method | Statement |
| --- | --- |
| `count(status)` | `count(*)` of `orders`, optionally `WHERE status = :status` |
| `page(status, offset, limit)` | one page of `orders`: `PLACED` oldest first (`placed_at ASC, id ASC`), `CONFIRMED` and all newest first (`DESC`); the guest flag is `customer_user_id IS NULL` and the review flag an `EXISTS` over the lines' `require_validation` |
| `header(id)` | the Order's snapshot columns, `version` and the guest flag |
| `lines(id)` | the line snapshot in `line_number` order |
| `history(id)` | `order_status_changes` by `occurred_at, order_version`, with the actor's username (`LEFT JOIN users`, `null` once the actor is deleted) |
| `lockForConfirm(id)` | `status`, `version` and `users.email IS NOT NULL` under `FOR UPDATE OF o` (only the Order row is locked) |
| `markConfirmed(id)` | `UPDATE orders SET status = 'CONFIRMED', version = version + 1`; any row count but 1 is an `IllegalStateException` |
| `insertStatusChange`, `insertOutbox` | the audit row (`PLACED` to `CONFIRMED`) and the `ORDER_CONFIRMED` outbox row |

No statement selects the customer's user id, username or email, the guest password verifier (only its version, Ticket 45), the placement identity or discount internals (D3); the only `UPDATE` writes `status` and `version` (D14). Statement counts are fixed (queue 2, detail 3; confirm adds 4 with an outbox row, 3 without): `StaffOrderPerformanceIT`.

Ticket 45: `header(id)` also selects `guest_credential_version` (only the version; no statement selects the guest password verifier). The detail's statement count is unchanged.

Ticket 37:

- Queue: `PENDING_FILTER` (status `PLACED`/`CONFIRMED`, a flagged line, no rejection, no approval of the current `contents_revision`), sorted oldest first; `PAGE` selects three review inputs (flagged, rejected, approved for the current revision) and builds the item through `ReviewState.of`.
- Detail: `HEADER` carries `contents_revision`; `reviews(orderId)` reads `order_reviews` with the actor's username, oldest first.
- Commands: `lockForReview` (`SELECT status, version, contents_revision ... FOR UPDATE`, no sub-select, D7), then `reviewState(orderId, revision)` in a second statement; `markCancelled`, `bumpVersion`, `insertReview`; `insertStatusChange` takes the from and to status and `insertOutbox` the event type.
