# `tests/workQueues.test.ts`

Source: [`tests/workQueues.test.ts`](../../tests/workQueues.test.ts)

## Purpose

U-F1 of Ticket 48: the `src/lib/workQueues.ts` client with an injected session and no server. Covers the one `GET /api/staff/work-queues` per read, the exact body projection (the ten queues in order, `MESSAGES` with null age, aging that sums to its count, the 50-person load list), refusal of malformed bodies, a bounded error that never reads the API message, `queueHref` (nine links, none for Out for delivery) and `ageParts` (whole days, hours, minutes, never negative).
