# `DeliveryOrderRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderRequestsTest.java)

Ticket 40 unit tests for [`DeliveryOrderRequests`](../../../../../main/java/bd/mediwish/order/DeliveryOrderRequests.java.md): the list query accepts exactly a required `status` (Ready or Out) and an optional canonical `page`, and refuses an empty query, `page` alone, empty, lower-case or other statuses, `-1`, `abc`, `01`, `1000000000`, `size`, `review` and repeated keys; a malformed or upper-case Order id is `OrderNotFoundException`; the pickup body is exactly the version.

Ticket 41: the outcome statuses are refused as list filters; delivered and failed bodies (exact keys, version rule, note rule) (U-B3).
