# `src/delivery/DeliveryOrderList.tsx`

Source: [`src/delivery/DeliveryOrderList.tsx`](../../../src/delivery/DeliveryOrderList.tsx)

## Purpose and behavior

`DeliveryOrderList` is the `/delivery` page body (Ticket 40 §8): the signed-in user's own assignments. It guards with `useSessionRedirect('delivery')` and is keyed by session generation.

- h1 "My deliveries" (`tabIndex=-1`), `role=group` pill tabs with `aria-pressed`: **Ready to pick up** (default) and **On the way**, no counts. Tab and page live in state only.
- Each `article.card.delivery-card`: Tracking Number and a brand status chip; the recipient; a `tel:` call link with the mobile; the address with a pin; a closed "N products" disclosure listing "name · sale unit × quantity"; the cash to collect. A Ready card shows **Picked up** when pickup is allowed, otherwise "Not ready for pickup yet. Check with the store." (no review wording). On the way cards have no action.
- **Picked up** opens "Picked up this parcel?" with the Tracking Number, **Back** and **Picked up**. The button is disabled while the request runs, so a double press sends one request; Back and Escape send nothing and return focus to the card's button.
- After every outcome the Ready page is read again, the dialog closes, focus moves to the heading and the persistent polite status region says: `200` "Picked up."; `404` "This order is no longer assigned to you."; `409` "This order changed. Check it and try again." unless the Order is now On the way ("Picked up."). After a lost answer (no or invalid answer, `5xx`) an Order still listed as Ready keeps the failure; otherwise up to five On the way pages are read: found is "Picked up."; "no longer assigned" only when it is proven gone (every On the way page read without it and the Ready list is a single page), otherwise the neutral "This order changed. Check it and try again." (more than 20 Ready or 100 On the way Orders cannot be proven). The previous outcome and failure are cleared when a pickup starts, so a repeated identical outcome (two pickups in a row) is a text change in the status region and is announced again. When the last card of a Ready page beyond the first is picked up, the new last page is read instead of showing a blank list. Other failures show the danger alert with **Try again**, which reloads only the list. A `401` ends the session (sign-in redirect).
- Empty states: "Nothing to pick up." and "Nothing on the way." A pager appears only past 20 items.

Review round 2: "no longer assigned" after a lost answer also requires that the reload was of Ready page one, since an emptied later page proves nothing. When the Ready reload after a pickup fails, a known outcome (picked up, no longer assigned, changed) is still told beside the list failure; only a lost answer shows the failure alone.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx.md) (Ticket 40 U-F5); browser specs `dispatch*.spec.ts` ([ticket-40-e2e.md](../../ticket-40-e2e.md)).

## Ticket 41

- Tabs are now **To deliver** (default, Out for delivery) then **Ready to pick up**. Empty state "Nothing to deliver.".
- An Out for delivery card shows a **Retry** danger chip beside the status chip and, as the first line of the card body (design `delivery-orders.html`), the muted line "Previous attempt {time}: “{note}”" (`.review-reason`, so a long unbroken note wraps at 375 px) when `previousAttempt` is set, and the card foot has **Delivered** (primary) and **Couldn't deliver** (danger outline). Ready cards are unchanged.
- **Delivered** opens a confirmation ("Mark as delivered?", Back and Delivered; one request despite a double press, `{version}`). **Couldn't deliver** opens the shared [`FailedAttemptDialog`](../shell/FailedAttemptDialog.tsx.md) ("Couldn't deliver this parcel?") with the required note. Back and Escape send nothing and return focus to the opening button.
- After an outcome the To deliver page is read again, the dialog closes, focus moves to the heading and the polite region says "Marked delivered." or "Failed attempt recorded."; `404` "This order is no longer assigned to you."; `409` "This order changed. Check it and try again." unless the reload shows it gone, which reads "This order was already updated.". A `400` on the failed command keeps the dialog open ("Check the note and try again."). A lost answer reloads once: the Order still listed at the sent version keeps the failure alert; absent is judged by a bounded scan of To deliver pages (five), then "already updated" (found elsewhere or gone) or the neutral "changed" when unproven. An answer of the wrong status is an invalid-response alert. When the last card of a later page is recorded the last page is read instead of a blank list. Nothing retries.

Verified by [`tests/DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx.md) (U-F3).

## Ticket 43

Plan section 8 (C14). While an Out for delivery card has `cancellationRequested`, its chip becomes the warning chip **Cancel requested** (replacing "Out for delivery"), the body opens with a warn alert ("Cancellation requested. Support will call you. Deliver only if they tell you to; otherwise return the parcel."), and **Delivered** is `btn-secondary` instead of `btn-primary` while still working (Delivered and Couldn't deliver are unchanged otherwise). Outcome copy is unchanged: a request arriving meanwhile gives "This order changed. Check it and try again." and a staff return gives "This order was already updated." Verified by [`DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx.md) (U-F5).
