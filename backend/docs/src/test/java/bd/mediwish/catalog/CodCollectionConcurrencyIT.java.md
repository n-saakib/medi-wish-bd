# `CodCollectionConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionConcurrencyIT.java)

Ticket 42 IT-42-06 a–e, g, h on real PostgreSQL (tag `integration`; methods also `concurrency` or `recovery`), ordering commands with an Order-row blocker and `ConcurrentDiscountIT.awaitBlocked`, never sleeping. 6 tests:

- **Two records at one version** (Moderator against Admin with different amounts; one session twice): one winner, its amount and name stored.
- **A record at the Out version** never writes a row, before or after Delivered; **record against void** and **void against void** have one winner.
- **Lost connection** while a record with a differing amount and a note waits for the lock: `500` without id, Tracking Number, amount or note, nothing written; the same request then succeeds once.
- **Failure at commit** of a record above the total and of its void (a trigger on `orders`, `cod_collections` and `refund_requests` in turn): nothing written, then accepted once with the excess request opened and withdrawn.

The restart case is in [`DeliveryOutcomeConcurrencyIT`](DeliveryOutcomeConcurrencyIT.java.md).
