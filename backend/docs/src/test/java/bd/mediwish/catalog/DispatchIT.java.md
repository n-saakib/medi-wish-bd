# `DispatchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchIT.java)

Ticket 40 IT-40-01 (tags `integration`, `contract`; K1–K4, K9, K10, K13, K16; AC1, AC3), Orders placed over HTTP through `DispatchTestApi` with controlled notification providers. 8 tests:

- **a Ready.** `ready` moves `CONFIRMED → READY_FOR_DELIVERY`, version + 1, shows the assignee `eligible: true`, one `assignments` entry and a history entry by the actor; one status row and one assignment row (request id, same instant and version); no dispatched snapshot; money fingerprint and outbox unchanged; the Order moves from the staff Confirmed filter to Ready.
- **b Refusals.** Customer, Moderator, Admin, demoted, closure-requested and unknown targets, a wrong version, and the `PLACED`, Ready, Out and `CANCELLED` statuses are each `409 STALE_UPDATE` with nothing written; the picker offers only eligible DeliveryPeople, the same for Moderator and Admin; the corrected command succeeds.
- **c Pending review.** `ready` does not wait for review: a flagged Order is Ready with `review: PENDING` and no review row.
- **d Reassign.** `assignment` keeps the status, adds one assignment row and no status or outbox row; the same assignee, a non-DeliveryPerson, and the Confirmed and Out statuses are refused; no unassign, unready or staff pickup route exists.
- **e Pickup.** The assignee's pickup returns the D14 item at `OUT_FOR_DELIVERY`, records the status row by the DeliveryPerson and the dispatched revision and instant; a replay is `409` and writes nothing.
- **f Review while Ready (K10).** Approval opens `pickupAllowed`; rejection cancels (`READY_FOR_DELIVERY → CANCELLED`), keeps the assignee for history and removes the Order from the delivery lists.
- **g After dispatch.** With a new contents revision (Ticket 39 stand-in), approve, reject, ready and assignment are all `409` with nothing written.
- **h Customer views (K13).** Account history and detail, guest tracking and staff guest search read Ready and then Out with unchanged keys and no assignee name or id.
