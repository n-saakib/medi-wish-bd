# `DeliveryOutcomeConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeConcurrencyIT.java)

Ticket 41 IT-41-06 a–g, l (tags `integration`, `concurrency`), never sleeping: barrier races of delivered × failed and delivered × delivered (two sessions of the assignee), retry × returned, retry × retry and returned × returned (Moderator and Admin); ordered races behind an Order-row blocker (returned then retry, delivered then failed); a demotion raced into the outcome transaction with two blockers (`404`, nothing written) and an outcome committed before a demotion; staff failed against the re-promotion of the ineligible assignee and retry against the demotion of its target, each in both orders. Each race has exactly one winner, the loser `409` or `404`, and one status row and one outbox row per accepted command (`assertOneOutcome`).
