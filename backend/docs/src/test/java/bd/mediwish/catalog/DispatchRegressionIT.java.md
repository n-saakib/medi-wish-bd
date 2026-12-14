# `DispatchRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchRegressionIT.java)

Ticket 40 IT-40-04 (tags `integration`, `regression`; R1; K5, K6, K7; AC2, AC3): no stale authority dispatches. Every refusal writes nothing. 6 tests:

- **a Revoked assignment.** After reassignment to D2, the old assignee's pickup is `404` at the old and the current version; D2 picks up.
- **b Revoked role (@cross-08-40).** A demoted assignee's old session is `401`; a new Customer session is `403` on pickup and the delivery list; the Order stays Ready with the assignee `eligible: false` and off the picker (`assertIneligible`) until staff reassign.
- **c Old review (@cross-37-40).** An approval of an older contents revision leaves `pickupAllowed: false` and the pickup `409` (`refused`).
- **d Catalog flag off (@cross-14-40).** Turning the Product's `requireValidation` off after Ready does not open the gate; the review stays `PENDING`.
- **e, f Closure-requested or promoted assignee.** Pickup is `404`; the assignee is shown ineligible; reassignment works.

**g No cutoff value opens the gate (Ticket 38 IT-38-04g, K16; @cross-38-40).** `noCutoffValueOpensTheDispatchGate` uses the catalog-flag fixture: for each of the three cancellation cutoffs set through the Admin route, `pickupAllowed` stays false and pickup `409` with nothing written; the default `READY_FOR_DELIVERY` is asserted first and restored in `finally`; approval of the current revision then lets pickup succeed.

Ticket 39 IT-39-04g (`@cross-39-40`, test first): `revisionRegatesReadyOrder` revises a flagged line of a Ready approved Order; the delivery item shows `pickupAllowed: false`, the pickup at the current version is `409`, nothing is written and `dispatched_contents_revision` stays unset; after re-approval at the then-current version the same assignee picks it up and the dispatched revision is the new contents revision.
