# `DeliveryOrderViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderViewsTest.java)

Ticket 40 unit tests for [`DeliveryOrderViews`](../../../../../main/java/bd/mediwish/order/DeliveryOrderViews.java.md): the item, line and page JSON keys in exact contract order, `cashToCollect` as `67.00`, `pickupAllowed` only while Ready with a review that permits dispatch, and text forms with no recipient data, line contents or total.

Ticket 41 (U-B5): the item key list ends with `previousAttempt`; `aPreviousAttemptHoldsExactlyItsTimeAndNote` (JSON keys `at`, `note`; no note in `toString()`).

Ticket 43: the item key list ends with `cancellationRequested`, and the flag is carried from the header to the item.
