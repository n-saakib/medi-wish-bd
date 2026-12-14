# `tests/fixtures/customerMessagesContract.json`

Source: [`tests/fixtures/customerMessagesContract.json`](../../../tests/fixtures/customerMessagesContract.json)

The Ticket 52 contract examples after Ticket 41 (implementation plan 4.2, T1): the seven event types the follow-up accepts, the derived bounds (397 items and 256 KiB per read, `occurrence` up to 200, at most 200 triples and 16 KiB per follow-up, the largest 200-triple body of 14 014 bytes (the plan's 14 015 counted a comma after the last triple), the 200-entry History bound they come from), a read with repeated Out-for-delivery notices told apart by `occurrence`, and the follow-up request for its open messages. Read by [`customerMessages.test.ts`](../customerMessages.test.ts.md), whose parity test fails if `knownEvents` or the labels drift from the event list. The backend keeps its own copy of the event list for `NotificationEventTypeParityTest`. All values are synthetic.

## Ticket 38

The `events` list gains `ORDER_CANCELLED`, as the backend contract file does.

## Ticket 35

`events` lists the three refund event types after Ticket 38's `ORDER_CANCELLED` (eleven events).

## Ticket 36

`events` gains `REFUND_COMPLETED`.
