# `NotificationRepository.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationRepository.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationRepository.java)

Native SQL through the `EntityManager` (so Hibernate statistics count every statement) over `notification_deliveries`, reading `outbox_events`, `orders` and `users`. Every time is the worker's `now`, never the database clock. No statement reads the guest password verifier. Result columns are cast to what Hibernate returns for PostgreSQL: `uuid` as `UUID`, `timestamptz` as `Instant` (the dialect maps it to `TIMESTAMP_UTC`).

| Method | Statement |
| --- | --- |
| `pendingFanOut(limit)` | Events of a known type with no delivery row (`NOT EXISTS`), oldest first, with whether the owner has an email. |
| `insertDelivery(...)` | One `PENDING` row due now; `ON CONFLICT (outbox_event_id, channel) DO NOTHING`. |
| `expiredLeases(now, limit)` | `SENDING` rows with `claimed_until < now`, `FOR UPDATE SKIP LOCKED`. |
| `claimNext(now, claimedUntil)` | One `UPDATE ... RETURNING` over a `MATERIALIZED` CTE that picks the oldest due `PENDING` row `FOR UPDATE SKIP LOCKED`; sets `SENDING`, increments `attempts`, sets the lease. |
| `messageFacts(eventId)` | Event type, Tracking Number, total, payment method, mobile and the owner's current email. |
| `record(id, attempt, accepted, transition, now)` | Applies a `DeliveryPolicy` transition only when `attempts` still equals the attempt and the row is `SENDING`, or, for an accepted result, was meanwhile recovered to `PENDING`/`UNKNOWN` without a new claim (E7 fence). `updated_at` becomes `GREATEST(updated_at, now)`, so a late accepted result recorded with its older pass time never moves it backwards. Returns 0 for a late result. |
| `status(trackingNumber)` | One statement: the Order left-joined to its events and deliveries, events by creation, SMS before EMAIL. |

## Ticket 53 backlog read

`backlog(now, exhaustedSince)` is one statement of four scalar subqueries: the oldest due `PENDING` `next_attempt_at`, the oldest expired `SENDING` `claimed_until`, the oldest known-type `outbox_events.created_at` with no delivery row yet, and the count of `FAILED`/`UNKNOWN` rows updated after `exhaustedSince`, excluding the expected outcomes `REJECTED` and `NO_RECIPIENT`. Each instant becomes an age at `now` (`null` when none). It returns counts and ages only, never a Tracking Number or contact, and writes nothing.

Ticket 37 amends the E14 boundary: `MESSAGE_FACTS` also reads `order_reviews`, only the rejection `reason` and only for an `ORDER_REJECTED` event (`CASE WHEN e.event_type = 'ORDER_REJECTED' THEN (SELECT r.reason ...) END`), so the reason is read at send time and never copied into the outbox. No other column of `order_reviews` is read.

## Ticket 52 customer messages and follow-up

- `orderExists(orderId)`: one `count(*)` on `orders` by id.
- `customerMessages(orderId)`: one statement, `outbox_events` by `order_id` (`ix_outbox_events_order`), numbered in a subquery with `row_number() OVER (PARTITION BY event_type ORDER BY created_at, id)` as `occurrence` before the join (so both channels share it; amended 2026-12-10 after Ticket 41), left-joined to `notification_deliveries` and to `users` (the follow-up username only). Order: `COALESCE(d.updated_at, e.created_at)` descending, then event `created_at` descending, SMS before EMAIL, then `e.id` as the final tiebreak (never returned). Rows become [`CustomerMessageViews`](CustomerMessageViews.java.md) items; no recipient, text, dedupe key, schedule, raw outcome or id leaves the repository.
- `followUp(orderId, message, actor, now)`: one `UPDATE` per listed triple; a `target` CTE picks the Order's `occurrence`-th event of the type (`ORDER BY created_at, id OFFSET :skip LIMIT 1`, `:skip = occurrence − 1`, the read's numbering), then the channel picks at most its one delivery, and only while `state IN ('FAILED','UNKNOWN') AND followed_up_at IS NULL`. It sets only `followed_up_at` and `followed_up_by`; `state`, `attempts`, `next_attempt_at`, `claimed_until` and `updated_at` are never written, so the worker, the Ticket 53 backlog and the read order are unaffected. Scalar parameters only. Returns 0 or 1.

The Ticket 53 `BACKLOG` count ignores `followed_up_at`, so following up does not clear `NOTIFICATIONS_EXHAUSTED` (business follow-up and service alerting stay separate).

Ticket 39: `MESSAGE_FACTS` left-joins the latest `order_revisions` row (`rev.revision_number = o.revision_number`); the `total` fact is `original_total` for `ORDER_PLACED` and `COALESCE(rev.total, original_total)` for every other event, so a pickup or retry asks for the revised cash to collect. The statement count is unchanged.

Ticket 35: `MESSAGE_FACTS` left-joins `refund_requests` on `outbox_events.refund_request_id`; the reason column reads the refund `decision_reason` for `REFUND_REJECTED`, and `approved_amount` maps to `OrderMessage.refundAmount`. No new statement.

Ticket 36 [D14]: `MESSAGE_FACTS` reads its last column as the `refunds.amount` of the request for `REFUND_COMPLETED` and `refund_requests.approved_amount` otherwise, so the notice states what was recorded. Same statement shape and count.
