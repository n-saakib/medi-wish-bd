# `OrderHistoryViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryViewsTest.java)

Ticket 33 U-B4: the detail serializes to exactly the contract 4.3 JSON, keys in order, with `originalQuantity`, `originalTotal` (also for a line reduced to 0), `cancellation` after `status` and `payment` last; money `17.2` is `"17.20"`, `0` is `"0.00"`, `1E+2` is `"100.00"`; `placedAt` keeps microseconds, milliseconds or whole seconds as `Instant.toString` prints them.

Ticket 35 and 36 U-B4: the customer payment shows only what each refund state allows, `COMPLETED` is shown as `REFUNDED` with the Refund amount and money date, the button uses C - R, and the text forms hold no amount or reason.

Ticket 38 U-B7: the guest view carries the cancellation option after the status, has no id and shows no credential.
