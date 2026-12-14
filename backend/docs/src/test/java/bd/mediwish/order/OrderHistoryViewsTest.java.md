# `OrderHistoryViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java)

Ticket 33 U-B4: a page and a detail serialize to exactly the contract 4.2 and 4.3 JSON, keys in order (an empty page too); money `17.2` is `"17.20"`, `0` is `"0.00"`, `1E+2` is `"100.00"`; `placedAt` keeps microseconds, milliseconds or whole seconds as `Instant.toString` prints them.

Ticket 38 U-B7: `cancellation` follows `status` in the account detail JSON and in the guest `TrackedOrder` keys for every option; `withLines` keeps it.

Ticket 39 (U-B7): the exact detail JSON carries `originalQuantity` and `originalTotal`, in key order, and nothing else.

Ticket 35 U-B4: the exact JSON gains `payment`; `theCustomerPaymentShowsOnlyWhatEachStateAllows` checks each state's fields and the text forms.

Merge with Ticket 38 (2026-12-13): the Ticket 38 guest-view test builds the detail with `CustomerPayment.NONE` and expects `payment` last.

Ticket 36 U-B4: `CustomerPayment` and `CustomerRefund` have the new components; the JSON gains `refunded` and `refundedOn`; `COMPLETED` is shown as `REFUNDED` with the Refund amount and the money date; the button logic uses C - R.
