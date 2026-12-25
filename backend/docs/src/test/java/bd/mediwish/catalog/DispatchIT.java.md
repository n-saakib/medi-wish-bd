# `DispatchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchIT.java)

Ticket 40 (tags `integration`, `contract`; K1–K4, K9, K10, K13, K16, K17, K20; AC1, AC3), Orders placed over HTTP through `DispatchTestApi` with controlled notification providers and the worker run by hand. 9 tests:

- **Ready.** `ready` moves `CONFIRMED → READY_FOR_DELIVERY`, version + 1, shows the assignee `eligible: true`, one `assignments` entry and a history entry by the actor; one status row and one assignment row (request id, same instant and version); no dispatched snapshot; money and outbox unchanged; the Order moves from the staff Confirmed filter to Ready.
- **Refusals.** A Customer, a Moderator, an Admin, a demoted, a closing and an unknown target (ready and assignment), the current assignee, a version one off and the wrong statuses (ready: Placed, Ready, Cancelled; assignment: Placed, Confirmed, Cancelled) are `409 STALE_UPDATE` with nothing written; an extra body field is `400`; the picker offers eligible people only, the same for Moderator and Admin. Out and later statuses are in `DeliveryOutcomeIT`.
- **Reassign.** Status kept, one assignment row, no status or outbox row; the old assignee's pickup is `404` and the Order leaves their list, the new one picks up; no unassign, unready or staff pickup route (the inventory reads the `RequestMappingHandlerMapping` beans).
- **Pickup.** `pickupAllowed` with no review row; another DeliveryPerson, a Moderator and an Admin get `404`, a version one off `409`, an extra field `400`; the assignee's pickup records status, actor, dispatched revision and instant once, and a replay is `409`.
- **Review while Ready (K10).** Approval opens `pickupAllowed`; rejection cancels, keeps the assignee for history, removes the Order from the delivery lists and makes its pickup `404`.
- **Customer views (K13).** Account history and detail, guest tracking and staff guest search read Ready and then Out with unchanged keys and no assignee name or id.
- **Identical 404s (security).** A foreign, unknown, malformed or upper-case id gives one `404` for pickup, ready and assignment, as the staff detail.
- **Pickup notice (`@cross-26-40`).** None at Ready or reassignment; one intent at the pickup's instant; exact SMS and email with the cash to pay; a customer without email and a guest get SMS only; nothing goes to a DeliveryPerson; a rejected send leaves the delivery `FAILED` and the Order Out.
- **Logs (security; K17, C18).** After refused decisions, a rejection with a reason, an approval, Ready, refused dispatch commands, the pickup and all notices, the captured log holds no reason, recipient, address, Product name, Tracking Number, password, guest password, cookie or token.

The role, route, body-shape and media-type checks of the former dispatch security class are in `RouteAccessIT` and the two request unit tests.
