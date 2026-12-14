# `DeliveryOrderViews.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryOrderViews.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryOrderViews.java)

Ticket 40 delivery projection (plan D14, OD9, OD10): only what is needed to hand the parcel over.

- `Page(items, page, size, totalItems)`.
- `Item(id, trackingNumber, version, status, pickupAllowed, recipientName, mobile, addressLine, city, lines, cashToCollect)` in contract key order; `cashToCollect` is the Order total as a two-decimal string (release 1 is COD only).
- `Line(name, saleUnit, quantity)`.
- `Header`: the stored columns plus the derived `ReviewState`; `item(header, lines)` sets `pickupAllowed` through `DispatchRules.pickupAllowed`, so a pending review shows only as `false`, never as review state or reason.
- The `toString` forms leave out recipient data and contents.

No customer profile, prices per line, review, history or other assignee. Covered by `DeliveryOrderViewsTest` and `DeliveryOrderViewIT`.

Ticket 41: `Item` and `Header` end with `previousAttempt`, `null` or `Attempt(at, note)` of the latest failed attempt, whoever recorded it (D13). `Attempt.toString()` holds only the time (D24).

Ticket 43 (D11): `Item` and `Header` gain a trailing `cancellationRequested` flag (after `previousAttempt`) so the delivery person sees that a cancellation was requested for an Out Order; it carries no reason, note or actor. Covered by `DeliveryOrderViewsTest`.
