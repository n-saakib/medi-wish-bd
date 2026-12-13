# `CancellationRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/CancellationRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CancellationRulesTest.java)

Ticket 38 U-B1 unit tests for [`CancellationRules`](../../../../../main/java/bd/mediwish/order/CancellationRules.java.md): the full 8 statuses × 3 cutoffs matrix of `selfService` and `option` as a literal table (plan section 5), so a rank off by one or a missing terminal status fails a named case; the cutoff status itself is always closed; an unknown status is never self-service; `support` over the 8 statuses at a matching version and at a version one lower and one higher.
