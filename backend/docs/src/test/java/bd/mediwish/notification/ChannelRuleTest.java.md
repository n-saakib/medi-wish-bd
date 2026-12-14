# `ChannelRuleTest.java`

Source: [`src/test/java/bd/mediwish/notification/ChannelRuleTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/ChannelRuleTest.java)

Ticket 26 U-N7 for [`ChannelRule`](../../../../../main/java/bd/mediwish/notification/ChannelRule.java.md): `ORDER_PLACED` is SMS only without an owner email (guest or account without one), SMS then EMAIL with one. Ticket 34: `ORDER_CONFIRMED` is EMAIL only, with or without the flag; every event type yields at least one channel for each Order its row is written for (an exhaustive switch over the types, so a new type fails to compile until it is listed).

Ticket 37 (U-B5): `ORDER_REJECTED` follows the `ORDER_PLACED` channels. 4 tests in all.

Ticket 40: `ORDER_OUT_FOR_DELIVERY` has the `ORDER_PLACED` channels, and the exhaustive switch covers it for guest and account Orders.

Ticket 41: `theDeliveryOutcomeNoticesUseTheOrderPlacedChannels` (U-B8).

Ticket 38 U-B6: `ORDER_CANCELLED` sends SMS, plus email only with an address.

Ticket 39 (U-B9): `ORDER_REVISED` uses the `ORDER_PLACED` channels (SMS; SMS and email with an email) and yields a channel for every Order a row is written for.

Ticket 35 U-B8: the exhaustive switch covers the `REFUND_*` types; `theRefundNoticesUseTheOrderPlacedChannels`.

Ticket 36 U-B8: `REFUND_COMPLETED` uses the `ORDER_PLACED` channels (SMS, plus email when the owner has one) and the exhaustive channel switch covers it.

Merge of Ticket 39 into Ticket 36 (2026-12-14): `ORDER_REVISED` and `REFUND_COMPLETED` share the guest-and-account expectation row with the three Ticket 35 types.
