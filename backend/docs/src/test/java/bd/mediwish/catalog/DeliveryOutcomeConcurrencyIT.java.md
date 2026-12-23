# `DeliveryOutcomeConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeConcurrencyIT.java)

Delivery outcomes under competing commands and failures (tag `integration`; methods also `concurrency` or `recovery`). Ordering uses direct-connection row locks and `ConcurrentDiscountIT.awaitBlocked`, never sleeping. 6 tests:

- **Queued pairs** behind the Order lock (two outcomes of one assignee from two sessions, two staff outcomes, Returned against retry, two retries): the first is accepted, the second is `409`, one status row and one outbox row; the winning retry's target is the assignee.
- **Demotion race.** A demotion committed inside the outcome transaction makes it `404` with nothing written; an outcome that commits first stays and the demotion succeeds.
- **Staff failed against re-promotion** and **retry against the demotion of its target**, each in both orders.
- **Failure at commit** of delivered, failed, staff failed, returned and retry, once with a trigger on `orders` and once on `outbox_events`, and a retry once more on `order_assignments`: `500` without id, Tracking Number or note, nothing written, then accepted once with one status and one outbox row.
- **Restart.** Outcomes, notes, dispatched snapshots, a recorded and a voided collection and waiting notices are unchanged after a restart, nothing is recorded again and each notice is sent once.
