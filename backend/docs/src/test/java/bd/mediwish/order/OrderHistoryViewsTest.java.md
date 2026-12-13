# `OrderHistoryViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java)

Ticket 33 U-B4: a page and a detail serialize to exactly the contract 4.2 and 4.3 JSON, keys in order (an empty page too); money `17.2` is `"17.20"`, `0` is `"0.00"`, `1E+2` is `"100.00"`; `placedAt` keeps microseconds, milliseconds or whole seconds as `Instant.toString` prints them.

Ticket 35 U-B4: the exact JSON gains `payment`; `theCustomerPaymentShowsOnlyWhatEachStateAllows` checks each state's fields and the text forms.
