# `src/lib/customerMessages.ts`

Source: [`src/lib/customerMessages.ts`](../../../src/lib/customerMessages.ts)

## Purpose and behavior

The staff client for one Order's customer messages (Ticket 52 plan 4.2). The server classifies each message; the client sees only a staff status (`PENDING`, `SENT`, `FAILED`, `UNCERTAIN`), a bounded reason and the follow-up record, never recipients, text or raw delivery states.

- `projectCustomerMessages(body)`: exactly `items` and `totalItems` (equal, at most `maxCustomerMessages` = 437 since Ticket 39, the largest Order within Ticket 41's 200-entry History bound plus 20 revisions); each item exactly `event`, `channel`, `occurrence` (an integer from 1 to `maxOccurrence` = 200; 1 is the Order's earliest event of that type), `status`, `reason`, `attempts`, `updatedAt`, `followedUp`. `channel` is `SMS`, `EMAIL` or null (a queued event: `PENDING`, 0 attempts, not followed up); `reason` is set exactly on `FAILED`; instants end in `Z`; `followedUp` is null or exactly `{by: string|null, at}`. `event` is an open non-empty string, so a new event type is shown with the generic label instead of failing the read. No `(event, channel, occurrence)` triple repeats (`messageKey(item)` is that identity), and a queued event is the only item of its event occurrence. Items keep the server's order; the client never re-sorts.
- `loadCustomerMessages(session, orderId)`: `GET /api/staff/orders/{orderId}/customer-messages`, read up to `maxCustomerMessagesBytes` (256 KiB) instead of the default 16 KiB.
- `markFollowedUp(session, orderId, messages)`: `POST …/customer-messages/follow-up` with exactly `{messages: [{event, channel, occurrence}]}`, answered with the fresh messages. Never retried; the server ignores triples that are no longer open.
- `openItems(items)` (failed or uncertain, not followed up), `followUpMessages(items)` (the `{event, channel, occurrence}` of the first `maxFollowUp` = 200 of them in received order, known event types only, since the server refuses others; 200 of the longest triples stay inside the shared 16 KiB request limit) and `eventLabelKey(event)` (the event itself when known, else `other`) are pure.

`knownEvents` lists the seven event types the follow-up accepts, including Ticket 41's `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` and `ORDER_RETURNED`; the contract fixture [`customerMessagesContract.json`](../../tests/fixtures/customerMessagesContract.json.md) and the `en.json` labels must match it.

Errors are the bounded `ApiError` of the shared client.

Verified by [`tests/customerMessages.test.ts`](../../tests/customerMessages.test.ts.md).

## Ticket 38

`knownEvents` gains `ORDER_CANCELLED` (eight events), as the shared contract fixture does; the staff Order's Customer messages section labels it from `customerMessages.events.ORDER_CANCELLED` and follow-ups may name it.


## Ticket 39

`knownEvents` gains `ORDER_REVISED` (nine events) and `maxCustomerMessages` is 437: the 397 of Ticket 41 plus two channels for each of at most 20 revisions, as the shared contract fixture and the backend contract say.

## Ticket 35

`knownEvents` gains `REFUND_REQUESTED`, `REFUND_APPROVED` and `REFUND_REJECTED`, so the follow-up list labels them and accepts them in the "mark followed up" body. `maxCustomerMessages` (397 before Ticket 39) bounds History-driven events and revisions only, because refund events are not History entries. Merged with Ticket 39 (2026-12-14) `knownEvents` holds twelve events (`ORDER_REVISED` before the refund three) and `maxCustomerMessages` is 437.

## Ticket 36

`knownEvents` gains `REFUND_COMPLETED` (thirteen events after the merge with Ticket 39, last in the list; the label "Refund sent" in `customerMessages.events`), so the follow-up list labels it and the "mark followed up" body accepts it. The contract fixture and the labels move with it.
