# `OrderHistoryServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/OrderHistoryServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderHistoryServiceTest.java)

Ticket 33 U-B3 over a mocked `OrderHistoryRepository`: the count and page queries receive exactly the principal's id and the page's `long` offset; a page at or past the count skips the page query and keeps `totalItems`; page 999,999,999 queries offset 19,999,999,980; an absent Order is `OrderNotFoundException` with no lines or payment read; a found Order reads the lines of that Order only and carries the paid and refunded amounts, the recorded Refund with its money date and the refund button. Closure-blindness is proved by `OrderHistoryIT`, not here.

Ticket 38 U-B4: the detail's `cancellation` follows the cutoff; `cancel` locks, then reads the cutoff, then writes (`InOrder`); refusals are stale with no write; an Order of another account is not found.

Ticket 43 U-B5: an Out or Failed Order with an open request reads `REQUESTED`, without one `SUPPORT`.
