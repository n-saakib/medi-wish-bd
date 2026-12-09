# `DispatchRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchRegressionIT.java)

Ticket 40 IT-40-04 (tags `integration`, `regression`; R1; K5, K6, K7; AC2, AC3): no stale authority dispatches. Every refusal writes nothing. 6 tests:

- **a Revoked assignment.** After reassignment to D2, the old assignee's pickup is `404` at the old and the current version; D2 picks up.
- **b Revoked role (@cross-08-40).** A demoted assignee's old session is `401`; a new Customer session is `403` on pickup and the delivery list; the Order stays Ready with the assignee `eligible: false` and off the picker (`assertIneligible`) until staff reassign.
- **c Old review (@cross-37-40).** An approval of an older contents revision leaves `pickupAllowed: false` and the pickup `409` (`refused`).
- **d Catalog flag off (@cross-14-40).** Turning the Product's `requireValidation` off after Ready does not open the gate; the review stays `PENDING`.
- **e, f Closure-requested or promoted assignee.** Pickup is `404`; the assignee is shown ineligible; reassignment works.

The cutoff-setting row of the regression matrix is Ticket 38's.
