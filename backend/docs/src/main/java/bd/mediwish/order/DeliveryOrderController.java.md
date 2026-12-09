# `DeliveryOrderController.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryOrderController.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryOrderController.java)

Ticket 40 delivery routes, authorized in `SecurityConfiguration` as DeliveryPerson and higher (TEST-32). The caller is always the principal's `userId`; the Order is named only by its UUID. There is no staff pickup route (OD2).

- `GET /api/delivery/orders?status=…[&page=…]`: parses the query with `DeliveryOrderRequests.list`, then returns the caller's page.
- `POST /api/delivery/orders/{orderId}/pickup` (JSON only, `{"version": n}`): parses the id first (malformed is `404`), then the body (`400`), then calls the service and returns the delivery item.

Servlet-only, like the other controllers. Covered by `DispatchSecurityTest` and the `Dispatch*IT` / `DeliveryOrderViewIT` classes.
