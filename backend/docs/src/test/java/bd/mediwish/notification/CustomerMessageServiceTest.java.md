# `CustomerMessageServiceTest.java`

Source: [`src/test/java/bd/mediwish/notification/CustomerMessageServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CustomerMessageServiceTest.java)

Ticket 52 U1 for [`CustomerMessageService`](../../../../../main/java/bd/mediwish/notification/CustomerMessageService.java.md) over a mocked repository and a fixed clock with nanoseconds: the read checks the Order, then answers its two items in order with their count; an unknown Order is `OrderNotFoundException` and writes nothing; a follow-up checks the Order, issues one `followUp` per listed triple with the clock truncated to microseconds and the actor, in event, channel, then occurrence order whatever the request order (the deadlock-avoiding lock order), and then answers a fresh read. 3 tests.
