# `NotificationEventTypeParityTest.java`

Source: [`src/test/java/bd/mediwish/notification/NotificationEventTypeParityTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/NotificationEventTypeParityTest.java)

Ticket 52 U1 parity check (amended 2026-12-10 after Ticket 41): the `NotificationEventType` and `NotificationChannel` constant names equal the contract fixture's `events` (seven, in order) and `channels` ([`customer-messages.json`](../../../../resources/contract/customer-messages.json.md)), so a new event type cannot reach the follow-up parser without the contract and its labels. 1 test.

Ticket 38: eight event types, with `ORDER_CANCELLED` last, in the enum and the fixture.

Ticket 39: the enum and the fixture list nine event types, `ORDER_REVISED` last.

Ticket 35: eleven types (`ORDER_CANCELLED`, then the three refund types), matching the contract fixture.

Ticket 36 U-B8: the contract fixture lists twelve events, `REFUND_COMPLETED` last, in the enum order.

Merge of Ticket 39 into Ticket 36 (2026-12-14): thirteen types, `..., ORDER_CANCELLED, ORDER_REVISED, REFUND_REQUESTED, REFUND_APPROVED, REFUND_REJECTED, REFUND_COMPLETED`, in the enum and the fixture.
