# `RefundServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/RefundServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundServiceTest.java)

Ticket 35 U-B5: account `404` and guest `401` before any read; an open request answered without a write; nothing refundable `409`; a new request written in order (lock, open, collection, insert at version + 1 with the request id, bump, intent, then the answer) at one microsecond instant.

Merge with Ticket 38 (2026-12-13): the service takes a mocked `StoreSettingsService` (cutoff `READY_FOR_DELIVERY`), and the answers are expected with `cancellation` `NONE` for the Delivered Order.

Merge with Ticket 39 (2026-12-14): the expected answer's `Summary` carries `originalTotal` (the total as placed, equal to the total for the unrevised fixture) and its line carries `originalQuantity`.

Ticket 43: the detail stubs return `Found`; a Delivered Order with a stale request flag still answers `cancellation = NONE`.
