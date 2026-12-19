# `MostSoldConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldConcurrencyIT.java)

Ticket 49 E2E-49-17 (tag `concurrency`), written test-first; waits are observed with `ConcurrentDiscountIT.awaitBlocked`, nothing sleeps. Two latched `runIfDue` calls with one instant give exactly one run; a held run-row lock makes the call return `false` at once with no warning and nothing written, and the next call runs; staff and public reads while a run waits at the Catalog version barrier show only the old list, a staff poller started before the hold sees the old and the new (`calculatedAt`, items) pair and nothing between; an Order delivered under the hold is absent from the held run and counted exactly once by the next; a Product deactivated while the held run waits queues behind it, both commit, and the Product leaves both reads while its stored row stays until the next run.
