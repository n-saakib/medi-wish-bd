# `tests/browser/dispatchPages.spec.ts`

Source: [`../../../tests/browser/dispatchPages.spec.ts`](../../../tests/browser/dispatchPages.spec.ts)

Ticket 40 T5 page specs on Chrome and Edge ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)):

- **E2E-40-01** (`@cross-25-40 @cross-30-40 @cross-33-40 @cross-34-40 @cross-44-40`): a Customer checks out in the browser; a Moderator confirms, marks ready for D1 (notice, chip, card, History) and finds the Order under **Ready**; the guest view and staff guest-order list show "Ready for delivery"; D1 follows **My deliveries**, sees exactly the two Orders with delivery data only, picks one up ("Picked up.", heading focused; its page sent exactly one `/api/delivery/` command, so session refreshes are not counted) and finds it under **On the way** after reload; the guest Order picked up through the API reads "Out for delivery" for the guest and staff; the Customer sees "Out for delivery" with no delivery-person data anywhere on the page; History adds the pickup; status rows, revision 1, one notice, money unchanged.
- **E2E-40-02** (`@cross-37-40`): a flagged Ready Order shows "Not ready for pickup yet. Check with the store." with no button or review detail, also after reload; an Admin approves; D1 picks it up once; History keeps Approved before Out for delivery; the dispatched revision is the approved one.
- **E2E-40-03** (`@security @cross-08-40 @cross-03-40`): another DeliveryPerson and a Moderator get "Nothing to pick up."; a Customer, once the account summary shows My orders, has no My deliveries link and is sent from `/delivery` to `/account` without a delivery request; a visitor goes to sign-in; D1 is sent from staff pages to `/account` and sees the Order.
- **E2E-40-04** (`@cross-34-40 @cross-08-40`): a Placed Order offers Confirm order, a Cancelled one no dispatch control; the picker of a Confirmed Order includes D1 and D2 and excludes a Customer, staff and a demoted DeliveryPerson; Mark ready without a choice is blocked; Escape sends nothing and returns focus.

Tags: `@t40`, `@t40-T5`. Written test-first on 2026-12-09.

Ticket 41 (2026-12-10): `/delivery` now opens on **To deliver** (Out for delivery); specs that need the Ready list press **Ready to pick up** first, E2E-40-01 reloads after the pickup, and E2E-40-03 checks both empty states.
