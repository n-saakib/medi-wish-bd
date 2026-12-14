# `RefundRecordNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordNotificationIT.java)

Ticket 36 IT-36-05 (written test-first): recording writes one `REFUND_COMPLETED` row in the record transaction, keyed to the completed request; the worker sends it on the `ORDER_PLACED` channels with the Tracking Number and the Refund's amount, never the reference, note, money date or staff name; a second cycle is occurrence 2 (Ticket 52) and a duplicate for one request is refused by the database; replays, stale and refused records write none; a failed send leaves the Refund unchanged and shows in Ticket 52's failed list with follow-up; every event type still renders. Log-capturing rows use the log fixture.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the every-event-type render check also places a three-pack Order for the email customer and revises it (`OrderRevisionTestApi.revisedOrder`), so all thirteen types, `ORDER_REVISED` included, are written and sent.
