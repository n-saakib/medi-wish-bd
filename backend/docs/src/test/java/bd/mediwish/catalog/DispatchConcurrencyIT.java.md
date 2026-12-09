# `DispatchConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchConcurrencyIT.java)

Ticket 40 IT-40-06 a–g (tags `integration`, `concurrency`; K8, K14; AC3), never sleeping. Symmetric races start behind a `CyclicBarrier` (`race`); ordered races are pinned with direct-connection blockers and `ConcurrentDiscountIT.awaitBlocked` (`queuedBehindOrderLock` on the Order row, `demoteUncommitted` and `shareUserRow` on the user row). Conflicting commands have exactly one winner (`assertOneWinner`) and the loser a bounded `409` or `404`, never `403` or `500`. 11 test runs:

- **a** Two `ready` at one version: one assignment row, one status change, version + 1.
- **b** `ready` against approve or reject: one winner; the status, review state and audit rows follow the winner.
- **c** Demotion of the target first: `ready`/`assignment` is `409` with nothing written. Command first: it commits, the role change then succeeds and the assignee shows `eligible: false`.
- **d** Pickup against reassignment follows the Order lock order: reassign first makes the pickup `404`; pickup first makes the reassignment `409`.
- **e** Pickup never dispatches a pending review: queued behind approve it is `409` (the next press works); ahead of approve or reject it is refused by the gate; a SQL check finds no flagged Order dispatched without an approval of its dispatched revision.
- **f** Duplicate pickups (two sessions) and duplicate reassignments: one status change and one `ORDER_OUT_FOR_DELIVERY` row; two assignment rows in total.
- **g** A demotion raced into the pickup transaction (Order and user-row blockers) is `404` with nothing written; a pickup committed before the demotion stands, and the demoted session is then `401`.
