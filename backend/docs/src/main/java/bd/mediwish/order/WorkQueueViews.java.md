# `WorkQueueViews.java`

The response records of `GET /api/staff/work-queues`; record order is the JSON key order and `null` is serialized, never omitted.

- `WorkQueues(asOf, agingBoundaryHours, queues, deliveryLoad)`: `asOf` is the database time of the read, the boundaries are the configured hours (default `[24, 72]`).
- `Queue(queue, count, oldestSince, aging)`: `aging` is the three bucket counts and sums to `count` (`MESSAGES`: `oldestSince` and `aging` are always `null`; an empty queue has a `null` `oldestSince`).
- `DeliveryLoad(people, totalPeople)` and `Person(username, ready, out)`: at most 50 people, busiest first.

Counts, times, boundaries and assignee usernames only; no Order id, Tracking Number, customer data or contents. Admin and Moderator receive the same body.
