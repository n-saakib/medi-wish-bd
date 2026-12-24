# `DeliveryOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java)

Ticket 40 and Ticket 41 U-B4 unit tests for [`DeliveryOrderService`](../../../../../main/java/bd/mediwish/order/DeliveryOrderService.java.md) with mocked repositories and a fixed clock:

- An ineligible caller (Moderator, Admin, closure-requested, unknown) gets an empty page and no Order query.
- A page reads the count, then the page at a `long` offset; past the end only the count is read.
- Pickup verifies the order lock → `findByIdForShare` → review state → Out update → status change (assignee as actor, request id) → `ORDER_OUT_FOR_DELIVERY` outbox → item, at one truncated instant.
- Delivered and failed write the status, one status row (note only for failed) and one outbox row, and nothing else on the Order, so no Cancellation Request is read.
- Outside the caller's visibility (absent, another or former assignee, status outside the command's set, ineligible caller) is `OrderNotFoundException`, even at a wrong version. A visible but stale, replayed or review-blocked command is `StaleUpdateException`. Both tables cover pickup, Delivered and failed, name each row and write nothing.

Users are Mockito mocks answered by method name, so they can be built inside another `when(...)`. 6 tests.
