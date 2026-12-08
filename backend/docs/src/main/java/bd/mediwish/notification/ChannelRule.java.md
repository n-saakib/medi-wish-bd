# `ChannelRule.java`

Source: [`src/main/java/bd/mediwish/notification/ChannelRule.java`](../../../../../../../src/main/java/bd/mediwish/notification/ChannelRule.java)

`channels(type, ownerHasEmail)`: SMS always; email too when the Order's owning account has an email at fan-out. Guests get SMS only. No preference or guest-password email setting is consulted, and every type includes SMS. Unit test: [`ChannelRuleTest`](../../../../../test/java/bd/mediwish/notification/ChannelRuleTest.java.md).
