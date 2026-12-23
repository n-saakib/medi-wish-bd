# `DeliveryOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java)

Ticket 40 unit tests for [`DeliveryOrderRequests`](../../../../../main/java/bd/mediwish/order/DeliveryOrderRequests.java.md): the list query accepts exactly a required `status` (Ready or Out) and an optional canonical `page`, and refuses an empty query, `page` alone, empty, lower-case or other statuses (the outcome statuses included), `-1`, `abc`, `01`, `1000000000`, `size`, `review` and repeated keys.

The pickup, delivered and failed bodies follow the staff version and note rules (Ticket 41 U-B2): each is accepted once, with a row or two refused to show the parser is wired; the full tables are in [`StaffOrderRequestsTest`](StaffOrderRequestsTest.java.md). The Order id segment uses the shared parser, covered by [`OrderHistoryRequestsTest`](OrderHistoryRequestsTest.java.md). 2 tests.
