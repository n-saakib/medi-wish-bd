# `tests/StaffOrderDetail.test.tsx`

Source: [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx)

## Purpose

Ticket 34 U-F3: [`StaffOrderDetail`](../src/staffOrders/StaffOrderDetail.tsx.md) through the session provider with a restored Admin session. jsdom has no modal dialogs, so `showModal`/`close` are polyfilled (keeping `open` and firing `close`).

Covers: the found view (chips, meta line, breadcrumb, line, totals, three closed disclosures, only Confirm order); a Confirmed Order's history with actor and "Staff" and no Confirm order; one confirm with the loaded version despite a double press, disabled dialog buttons while pending, "Order confirmed." and heading focus; Cancel without a request and focus back on Confirm order; a `409` reload with the stale alert; a lost answer reloading once into "went through" (same user), stale (another user) or the failure with **Try again** (still Placed); **Try again** only reloading, with Confirm order hidden until a held reload settles; a `403` keeping the Order with no reload; not found for a malformed id (no request) and a `404` with the one Orders link; and a failed load with **Try again**.

Ticket 45: the fixtures carry `guestAccess` (`null` for an account Order, `{credentialVersion: 3}` for a guest Order), so the found view of a guest Order lists **Regenerate password** among its buttons. The Ticket 45 block checks that an account Order has no **Guest password** section, a guest Order shows it, and a `409` from the dialog closes it, reloads the detail once and shows "The password changed meanwhile. Review the order before regenerating." A fresh verified answer keeps the dialog and the shown password open with no reload; **Done** closes it, reloads the detail once, removes the password from the page, and the next command sends the reloaded `credentialVersion` (4 after 3).

**Ticket 37 (U-F5).** The card appears for pending Placed and Confirmed Orders only; Cancelled and Rejected chips, no actions, and the History merge with the decision before its cancellation; the Approved chip and no chip when no review is needed. The first test's button list now includes Approve and Reject order.

## Ticket 40

A Confirmed Order now shows **Mark ready for delivery** in place of Confirm order, including after a confirm and its went-through or stale reload.

## Ticket 41

History entries carry `note: null`; the Failed delivery, Delivered and Returned cases are covered through [`DispatchSection.test.tsx`](DispatchSection.test.tsx.md).

## Ticket 52

`mount` keeps the customer-messages reads out of `requests` (they are in `messageRequests`) and answers them with an Order without messages unless a test supplies its own answer, so the earlier request lists are unchanged. The disclosure list now includes **Customer messages**. A new block checks the alert with the delivery mobile, the section before History, the re-read on a version change and the failed read with **Try again** while the Order stays usable.

**After Ticket 41 (2026-12-10).** Message fixtures carry `occurrence`; the expected alert is built from `messages/en.json`; a new case shows two failed Out-for-delivery SMS occurrences as the plural "2 customer messages…" alert.

## Ticket 42

The Payment disclosure summary now carries the chip (`Payment COD · not collected`, `chip chip-warn`) and the figures `Order total৳71.25Collected৳0.00`. Collection behaviour is covered by [`tests/CollectionSection.test.tsx`](CollectionSection.test.tsx.md).

After merging Tickets 42 and 52, the disclosure lists in both blocks read Delivery details, `Payment COD · not collected`, Customer messages, History.
## Ticket 38

Adds the Cancel order units (U-F6): the action only on Placed, Confirmed and Ready Orders, the dialog with its counter, Keep order and Escape sending nothing, the reason checks (empty, blank, 501 characters, control character) without a request, the single `{version, reason}` request with the stripped reason, the notices, reloads after a 409 or a lost answer, a 400 kept inside the dialog, and the History lines. Button expectations now include **Cancel order**.


## Ticket 39

The header button lists include **Reduce or remove** before **Cancel order**. U-F3 adds: no tabs and the placed totals on an unrevised Order; on a revised Order the Current tab's lines (Removed chip and struck line, "{from} → {to}"), the Original tab's original quantities and amounts, Arrow, Home and End keys between the tabs, the revised totals, and the History line "Revision vN: … · time · Staff" for a deleted actor with its "Agreement: …" line.
