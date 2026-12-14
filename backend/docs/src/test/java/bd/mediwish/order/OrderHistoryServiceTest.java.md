# `OrderHistoryServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryServiceTest.java)

Ticket 33 U-B3 over a mocked `OrderHistoryRepository`: the count and page queries receive exactly the principal's id and the page's `long` offset; a page at or past the count skips the page query and keeps `totalItems`; page 999,999,999 queries offset 19,999,999,980 (the mocked count exceeds it, so the page query runs; an `int` offset turns it red); an absent Order is `OrderNotFoundException` with no lines query; a found Order reads the lines of that Order only. Closure-blindness is proved by `OrderHistoryIT`, not here.

Ticket 38 U-B4: the detail's `cancellation` follows the cutoff; `cancel` locks, then reads the cutoff, then writes (`InOrder`); refusals are `409` with no write; an Order of another account is `404`; past the end the cutoff is not read.

Ticket 39: builders take the original quantity and the original total.

Ticket 35: the service uses a real `CustomerPayments` over mocked repositories; the detail carries the paid amount and `canRequestRefund`.

Merge with Ticket 38 (2026-12-13): the service is built with both tickets' dependencies; the `order()` helper starts from `CustomerPayment.NONE`, and the expected views carry `cancellation` and `payment`.

Ticket 36 U-B4: `latestVisible` is stubbed with R = 0; `aRefundedOrderCarriesTheRecordedTotalAndTheMoneyDate` answers `refunded 250.00`, the `REFUNDED` state and the date, with the button kept while C - R > 0.

Ticket 43 U-B5: `find` stubs return `Found`; a new test shows `REQUESTED` only for Out or Failed with an open request (else `SUPPORT`) and `NONE` for terminal statuses whatever the flag.

Merge with Ticket 36 (2026-12-14): the Ticket 36 refunded-Order test stubs `find` with `found(order, false)`, the Ticket 43 `Found` wrapper with no open request.
