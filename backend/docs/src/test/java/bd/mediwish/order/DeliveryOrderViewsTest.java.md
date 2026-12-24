# `DeliveryOrderViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java)

Ticket 40 unit tests for [`DeliveryOrderViews`](../../../../../main/java/bd/mediwish/order/DeliveryOrderViews.java.md): the item, line and page JSON keys in exact contract order and `cashToCollect` as `67.00`; a previous attempt is exactly `at` and `note`; `cancellationRequested` comes from the header while the status stays the Order's; `pickupAllowed` is false under a pending review. Text forms hold no recipient data, line contents, total or attempt note. 2 tests.
