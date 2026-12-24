# `DeliveryOrderViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOrderViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOrderViewIT.java)

The delivery projection `GET /api/delivery/orders` over HTTP on real PostgreSQL (tag `integration`; each method also carries `contract`, `performance` or `regression`). 5 tests, each with its own Delivery persons:

- **Membership and keys.** A Delivery person lists only their own Ready and Out Orders with exactly the delivery keys and database values; a pending review shows only as `pickupAllowed: false`; other people, Moderators and Admins see none.
- **Outcomes and previous attempt.** Delivered, failed and returned Orders leave the lists; a retried one carries the latest failure's time and note.
- **Paging.** 21 retried Orders: 20 per page, oldest first, every card with its attempt, a page past the end empty; a full page costs exactly the statements of a one-item page; an outcome status is `400`.
- **Ineligible caller.** Promoted or closing, the former assignee sees empty lists and gets `404` on pickup, Delivered and failed with nothing written; restored, both Orders are listed and Delivered works.
- **Cancellation flag.** `cancellationRequested` is true only at Out with a request; a staff Returned takes such an Order off the list, and the assignee's Delivered is then `409` with nothing written and no collection row.
