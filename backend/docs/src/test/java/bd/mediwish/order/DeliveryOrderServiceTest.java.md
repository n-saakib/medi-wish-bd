# `DeliveryOrderServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryOrderServiceTest.java)

Ticket 40 unit tests for [`DeliveryOrderService`](../../../../../main/java/bd/mediwish/order/DeliveryOrderService.java.md) with mocked repositories and a fixed clock:

- An ineligible caller (Moderator, Admin, closure-requested, unknown) gets an empty page and no Order query.
- A page reads the count, then the page at a `long` offset; past the end only the count is read.
- Pickup verifies the order lock → `findByIdForShare` → review state → Out update → status change (assignee as actor, request id) → `ORDER_OUT_FOR_DELIVERY` outbox → item, at one truncated instant.
- Outside visibility is `OrderNotFoundException`; a visible but stale, replayed or review-blocked pickup is `StaleUpdateException`; neither writes.

Users are Mockito mocks answered by method name, so they can be built inside another `when(...)`.

Ticket 41 (U-B4): delivered and failed write status, one status row (note only for failed) and one outbox row; non-assignee, ineligible caller and statuses outside the assigned set are `NOT_FOUND`, a wrong version or non-Out status `STALE`, each with nothing written (`assertNoOutcomeWritten`).

Ticket 43 (AC4): the `Item` fixtures carry `cancellationRequested`; a new test shows Delivered and failed are accepted without reading any cancellation request or note state.
