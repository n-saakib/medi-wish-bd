# `tests/workQueues.test.ts`

Source: [`tests/workQueues.test.ts`](../../tests/workQueues.test.ts)

## Purpose

U-F1 of Ticket 48: the planned `src/lib/workQueues.ts` client with an injected session and no server. Covers the one `GET /api/staff/work-queues` per read, the exact body projection (the ten queues in order, `MESSAGES` with null age, key order, aging that sums to its count, the 50-person load list), refusal of malformed bodies, bounded errors that never read the API message, `workQueuesRefreshMs` (30 000), `queueHref` (nine links, none for Out for delivery) and `ageParts` (whole days, hours, minutes, never negative).

Written test-first on 2026-12-19; fails until the client exists.
