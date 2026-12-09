# `DeliveryOrderViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOrderViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOrderViewIT.java)

Ticket 40 IT-40-03 (tags `integration`, `contract`; K11, K12; AC4): the delivery projection `GET /api/delivery/orders`. 4 tests:

- **Membership and keys.** D1 lists only their own Ready and Out Orders (a confirmed, never-ready Order is absent); every item passes the D14 check and its tracking number, recipient, mobile, address, city, `cashToCollect` (the Order total), version and lines (name, sale unit, quantity) equal the database values; a pending review shows only as `pickupAllowed: false`. Another DeliveryPerson, a Moderator and an Admin see none of them (staff lists are empty with `totalItems: 0`).
- **Paging.** 21 Orders: 20 per page, page 1 holds one, a page past the end is empty, oldest first by `placed_at`, then id.
- **Query rules (4.5).** A missing, empty, wrong-case or non-dispatch status, a negative, non-numeric or huge page, repeated parameters, `size` and `review` are `400 INVALID_REQUEST`; `?status=OUT_FOR_DELIVERY&page=0` is the positive control.
- **Ineligible caller (K6, K11).** Promoted to Moderator or closure-requested, the former assignee sees empty lists and gets `404` on pickup with nothing written; restored, the Order is listed again.
