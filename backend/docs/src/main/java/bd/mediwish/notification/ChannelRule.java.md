# `ChannelRule.java`

Source: [`src/main/java/bd/mediwish/notification/ChannelRule.java`](../../../../../../../src/main/java/bd/mediwish/notification/ChannelRule.java)

`channels(type, ownerHasEmail)`: `ORDER_PLACED` is SMS always, plus email when the Order's owning account has an email at fan-out (guests get SMS only). `ORDER_CONFIRMED` (Ticket 34) is email only, unconditionally: its row is written only for an account with an email, and an email removed before sending ends the delivery `FAILED`/`NO_RECIPIENT`. No preference or guest-password email setting is consulted. The Ticket 26 rule "every type includes SMS" became "every type yields at least one channel for each Order its row is written for" (Ticket 34 D9). Unit test: [`ChannelRuleTest`](../../../../../test/java/bd/mediwish/notification/ChannelRuleTest.java.md).

Ticket 37 (D9): `ORDER_REJECTED` shares the `ORDER_PLACED` branch: SMS to the delivery mobile always, email only when the account has an email (a guest's checkout email is not used).

Ticket 40: `ORDER_OUT_FOR_DELIVERY` uses the `ORDER_PLACED` channels (SMS always, email when the owning account has one).

Ticket 41 (OD1) routes `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` and `ORDER_RETURNED` like `ORDER_PLACED`: SMS always, email when the owning account has an address. Covered by `ChannelRuleTest`.

Ticket 38: `ORDER_CANCELLED` uses the `ORDER_PLACED` channels: SMS always, email when the owning account has an address.

Ticket 39: `ORDER_REVISED` joins the `ORDER_PLACED` group (SMS always, email when the owning account has one). Covered by `ChannelRuleTest`.

Ticket 35: the three `REFUND_*` events use the `ORDER_PLACED` channels (an email when the customer has one, otherwise SMS).

Ticket 36: `REFUND_COMPLETED` uses the `ORDER_PLACED` channels (SMS always, email when the account has one; a guest gets SMS only), as the other refund notices.
