# `CancellationRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/CancellationRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CancellationRulesTest.java)

Ticket 38 U-B1 and Ticket 43 U-B1 unit tests for [`CancellationRules`](../../../../../main/java/bd/mediwish/order/CancellationRules.java.md): one literal table of the 8 statuses × 3 cutoffs (plan section 5) checks `option` without and with a request (`REQUESTED` only for Out and Failed) and `selfService`, so the cutoff status itself is closed, and an unknown status is never self-service; `support`, `request`, `note` (the 20-note cap, one version lower and higher), `requestOpen` and `requestOutcome` over all eight statuses. 6 tests.
