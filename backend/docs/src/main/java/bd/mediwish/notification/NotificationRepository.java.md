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
