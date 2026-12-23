# `RefundServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/RefundServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundServiceTest.java)

Ticket 35 and Ticket 36 U-B5: a submit outside the caller's Order (account `404`, guest `401`) reads nothing; an open request is answered without a write and without reading R; nothing refundable (nothing collected, or R = C) is `409`; a new request is written in order (lock, open, collection, R, insert at version + 1 with the request id, bump, intent, then the answer) at one microsecond instant, for C − R (R 0 and 200). Refund notes and references are checked. The service takes a mocked `StoreSettingsService` (cutoff `READY_FOR_DELIVERY`), so a Delivered Order answers `cancellation = NONE`. 5 tests.
