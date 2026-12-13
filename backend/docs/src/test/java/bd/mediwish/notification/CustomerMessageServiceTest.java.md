# `CustomerMessageServiceTest.java`

Source: [`src/test/java/bd/mediwish/notification/CustomerMessageServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CustomerMessageServiceTest.java)

Ticket 52 U1 for [`CustomerMessageService`](../../../../../main/java/bd/mediwish/notification/CustomerMessageService.java.md) over a mocked repository and a fixed clock with nanoseconds: the read checks the Order then reads; an unknown Order is `OrderNotFoundException`; a follow-up checks the Order, issues one `followUp` per listed triple with the clock truncated to microseconds and the actor, then rereads; the updates run in event, channel, then occurrence order whatever the request order (the deadlock-avoiding lock order; nine triples including `ORDER_OUT_FOR_DELIVERY/SMS` occurrences 1, 2 and 10) (amended 2026-12-10 after Ticket 41); an unknown Order writes nothing. 4 tests.
