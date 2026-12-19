# `src/lib/workQueues.ts`

Source: [source](../../../src/lib/workQueues.ts).

## Purpose

The Ticket 48 work-queue boundary: `GET /api/staff/work-queues` through the session's `authenticatedFetch`. The answer is untrusted and projected strictly; nothing is logged or stored.

## Interface

- `workQueueNames` and `WorkQueueName`: the ten queues in the server's order. Types `WorkQueue`, `DeliveryPerson`, `WorkQueues`.
- `loadWorkQueues(session)`: a GET without a query; accepts only a `200` that passes the projection, otherwise `INVALID_RESPONSE`; errors are the bounded `ApiError`. No retry of its own.
- `projectWorkQueues(body)`: exactly `asOf`, `agingBoundaryHours`, `queues`, `deliveryLoad`; a UTC `asOf` with 0, 3, 6 or 9 fraction digits; two whole-hour boundaries, positive and increasing; the ten queues in order with exactly the four keys; for every queue but `MESSAGES` three non-negative bucket counts that sum to `count` and an `oldestSince` instant exactly when `count` is above 0; `MESSAGES` with `oldestSince` and `aging` null; at most 50 people with a username of 1 to 50 characters, non-negative `ready` and `out` totalling at least 1 and not increasing down the list, and `totalPeople` at least the people listed. Otherwise `undefined`.
- `queueHref(queue)`: `/staff/orders?tab={queue}`, or `null` for Out for delivery (no queue tab). Never under `/admin`.
- `ageParts(asOf, since)`: whole days, hours and minutes of `asOf - since`; a negative age counts as 0.
- `workQueuesRefreshMs` (30 000): the read interval of a visible dashboard. The 30 s schedule uses [`refreshDelay`](reports.ts.md).

## Verification

[`tests/workQueues.test.ts`](../../tests/workQueues.test.ts.md), [`tests/workQueuesContract.test.ts`](../../tests/workQueuesContract.test.ts.md) and [`tests/workQueues.integration.test.ts`](../../tests/workQueues.integration.test.ts.md) (real API).
