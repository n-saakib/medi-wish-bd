# `DispatchGateIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchGateIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchGateIT.java)

Ticket 40 IT-40-02 (tags `integration`, `contract`, `regression`; I1; K5, K6; AC1, AC2): the dispatch gate matrix. Each Order is ready for DeliveryPerson D1, who attempts the pickup. 6 tests:

- **a Plain.** `pickupAllowed: true`; the pickup succeeds.
- **b Pending review.** `refusedByTheGate`: the item read from D1's list shows `pickupAllowed: false`; a pickup at exactly that version is `409 STALE_UPDATE`, nothing written, version unchanged.
- **c, g Approved current revision.** The gate opens; the dispatched revision equals the approved and current revision. After a later revision bump (Ticket 39 stand-in) approve, reject, ready, assignment and pickup are all `409`; the dispatched revision, instant, line rows and the listed lines never change.
- **d Stale approval.** An approval of revision 1 does not count once the contents are revision 2; a re-approval opens the gate, both review rows are kept and revision 2 is dispatched.
- **e Rejected.** Pickup is `404 NOT_FOUND` (outside visibility), nothing written, and the Order is no longer listed.
- **f Non-assignee.** Another DeliveryPerson and a Moderator get `404`; only the assignee picks up and is the status-change actor.
