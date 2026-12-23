# `DispatchConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchConcurrencyIT.java)

Tickets 37 and 40 (IT-37-03, IT-37-06, IT-40-06, IT-40-09; tag `integration`, with `concurrency` or `recovery` on each method; K8, K14, K15; AC2, AC3, AC6), never sleeping to order two requests: a direct-connection blocker holds the Order row (or the chosen person's user row) and `ConcurrentDiscountIT.awaitBlocked` fixes the order of the waiting requests. 10 methods, 11 runs:

- **Two review decisions.** The queued second decision is `409` (approve then reject, reject then reject, and with the next version approve then reject and approve then approve); one review row, version + 1, the first one's status and notice.
- **Review against confirm.** The second is `409`; sent again at the new version it succeeds (approve/confirm, confirm/approve, confirm/reject) or stays `409` (reject then confirm), with exact status rows and notices.
- **Ready.** Ready against Ready, approve or reject in both orders, and two reassignments to different people: one winner, one assignment row per accepted command.
- **Pickup.** Reassignment first: the old assignee gets `404`. Pickup first: reassignment is `409`. Two sessions of the assignee: one status row and one notice.
- **Pending review.** Pickup never dispatches a pending Order, whichever side of an approval or rejection it waits on.
- **Demotion of the target** (`ready`, `assignment`): behind it `409` with nothing written; before it the command commits and the assignee shows `eligible: false`.
- **Demotion of the assignee against pickup.** Raced into the pickup transaction it is `404` with nothing written; a pickup committed first stands and the session is then `401`.
- **Lost connection** while pickup waits for the lock: `500`, nothing written, the retry records it once.
- **Failure at commit** of approve, reject, ready, assignment and pickup (Order update), and of reject and pickup at the outbox insert: `500` naming no Order, Tracking Number or reason, nothing written, the retry adds exactly one row of each kind.
- **Restart.** Details, rows, delivery lists and the Review queue are unchanged; waiting confirmation, rejection and out-for-delivery notices are sent once; the Ready Order can then be picked up.
