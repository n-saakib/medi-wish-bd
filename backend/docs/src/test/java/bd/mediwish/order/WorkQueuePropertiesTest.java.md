# `WorkQueuePropertiesTest.java`

Source: [`src/test/java/bd/mediwish/order/WorkQueuePropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/WorkQueuePropertiesTest.java)

Ticket 48 U-B1: the aging-boundary rules of `WorkQueueProperties` (exactly two, positive whole hours of at most ten years, strictly increasing; 87,600 hours is accepted, 87,601 and a huge value are refused); each refusal is a runtime exception at construction, so a bad configuration fails the start. 2 tests.
