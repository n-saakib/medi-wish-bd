# `customer-messages.json`

Source: [`src/test/resources/contract/customer-messages.json`](../../../../../src/test/resources/contract/customer-messages.json)

Ticket 52 contract fixture (amended 2026-12-10 after Ticket 41), read from the test classpath as `/contract/customer-messages.json`:

- `events`: the seven `NotificationEventType` names in enum order; `channels`: `SMS`, `EMAIL`.
- `bounds`: History entries 200, read items 397, read bytes 262 144 (256 KiB), `occurrence` ceiling 200, follow-up triples 200, follow-up bytes 16 384 and the largest 200-triple body, 14 014 bytes (as the frontend copy).
- `read`: the plan 4.2 example body (six items with `occurrence`); `followUp`: a one-triple body.

Used by [`NotificationEventTypeParityTest`](../../java/bd/mediwish/notification/NotificationEventTypeParityTest.java.md) and [`CustomerMessageRequestsTest`](../../java/bd/mediwish/notification/CustomerMessageRequestsTest.java.md). The frontend keeps its own copy under `frontend/tests/fixtures/`.

Ticket 38: `events` ends with `ORDER_CANCELLED`.

Ticket 39: `events` gains `ORDER_REVISED`; `readItems` is 437.

Ticket 35: the event list gains `REFUND_REQUESTED`, `REFUND_APPROVED` and `REFUND_REJECTED` after `ORDER_CANCELLED` (eleven events).

Ticket 36: `events` lists `REFUND_COMPLETED` last (twelve events); the other sections are unchanged.

Merge of Ticket 39 into Ticket 36 (2026-12-14): `events` is `..., ORDER_CANCELLED, ORDER_REVISED, REFUND_REQUESTED, REFUND_APPROVED, REFUND_REJECTED, REFUND_COMPLETED` (thirteen); `readItems` stays Ticket 39's 437.
