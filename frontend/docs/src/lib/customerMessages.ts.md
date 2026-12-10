# `src/lib/customerMessages.ts`

Source: [`src/lib/customerMessages.ts`](../../../src/lib/customerMessages.ts)

## Purpose and behavior

The staff client for one Order's customer messages (Ticket 52 plan 4.2). The server classifies each message; the client sees only a staff status (`PENDING`, `SENT`, `FAILED`, `UNCERTAIN`), a bounded reason and the follow-up record, never recipients, text or raw delivery states.

- `projectCustomerMessages(body)`: exactly `items` and `totalItems` (equal, at most 8); each item exactly `event`, `channel`, `status`, `reason`, `attempts`, `updatedAt`, `followedUp`. `channel` is `SMS`, `EMAIL` or null (a queued event: `PENDING`, 0 attempts, not followed up); `reason` is set exactly on `FAILED`; instants end in `Z`; `followedUp` is null or exactly `{by: string|null, at}`. `event` is an open non-empty string, so a new event type is shown with the generic label instead of failing the read. No `(event, channel)` pair repeats, and a queued event is the only item of its event.
- `loadCustomerMessages(session, orderId)`: `GET /api/staff/orders/{orderId}/customer-messages`.
- `markFollowedUp(session, orderId, messages)`: `POST …/customer-messages/follow-up` with exactly `{messages: [{event, channel}]}`, answered with the fresh messages. Never retried; the server ignores pairs that are no longer open.
- `openItems(items)` (failed or uncertain, not followed up), `followUpMessages(items)` (their `{event, channel}`, known event types only, since the server refuses others) and `eventLabelKey(event)` (the event itself when known, else `other`) are pure.

Errors are the bounded `ApiError` of the shared client.

Verified by [`tests/customerMessages.test.ts`](../../tests/customerMessages.test.ts.md).
