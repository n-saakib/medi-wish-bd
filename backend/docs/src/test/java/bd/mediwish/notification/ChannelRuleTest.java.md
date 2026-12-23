# `ChannelRuleTest.java`

Source: [`src/test/java/bd/mediwish/notification/ChannelRuleTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/ChannelRuleTest.java)

Ticket 26 U-N7 and the later notice tickets (34, 35, 36, 37, 38, 39, 40, 41) for [`ChannelRule`](../../../../../main/java/bd/mediwish/notification/ChannelRule.java.md): one literal table gives the channels of each of the 13 event types with and without an owner email (`ORDER_CONFIRMED` is email only either way; every other type is SMS, then email when there is an address). The table is first compared with `NotificationEventType.values()`, so a new type fails until it is listed. 1 test.
