# `src/staffOrders/StaffOrderDetail.tsx`

Source: [`src/staffOrders/StaffOrderDetail.tsx`](../../../src/staffOrders/StaffOrderDetail.tsx)

## Purpose and behavior

`StaffOrderDetail()` is the `/staff/orders/{orderId}` body (Ticket 34 plan §7.2–7.3, `agent-docs/ui-design/staff-order-detail.html`), read through [`loadStaffOrderDetail`](../lib/staffOrders.ts.md) and confirmed through `confirmStaffOrder`. Guarded by `useSessionRedirect('staff')`; the view is keyed by session generation and id.

- Every view starts with a breadcrumb whose **Orders** link goes to `/staff/orders` (the page's only Orders link).
- Found: the Tracking Number as the `h1`; chips for the status, "Review pending" (only when pending) and "Guest" (only for a guest Order); "Placed {date} · Cash on Delivery"; **Confirm order** only while Placed. A Products card lists each line (name, "Requires review" chip when flagged, generic name, "{Sale Unit} · {quantity} × {unit price}", line total) and Items, Saving (when not zero), Delivery and Total. Three closed disclosures follow: **Delivery details** (recipient, mobile, address, city), **Payment** ("Cash on Delivery · not collected") and **History** ("Placed · {time}", "Confirmed · {time} · {username}", or "Staff" for a deleted actor). Nothing else from a profile is shown.
- **Confirm order** opens a native modal dialog ("Confirm this order?", the plan body text, Cancel then Confirm order). Focus is trapped (`trapFocus`); Cancel or Escape closes it, returns focus to Confirm order and sends nothing. While pending, both buttons are disabled, Escape is ignored and a second press sends nothing. Once a confirm outcome has placed focus, the dialog’s later `close` event leaves it there.
- Outcomes (plan §7.3), each closing the dialog: success shows the Confirmed Order and "Order confirmed." (`role=status`) and focuses the heading. `409 STALE_UPDATE` reloads once and shows "This order changed after you opened it. The latest version is shown." (`role=alert`). An uncertain failure (no answer, an invalid answer or a `5xx`) reloads once: Confirmed by the signed-in user shows "Your confirmation went through." (`role=alert`); Confirmed by someone else shows the stale notice; still Placed shows the failure alert with **Try again**. Another refusal (`400`/`403`) keeps the Order and shows the failure. A `404` shows the not-found view. A `401` is the session's expiry.
- **Try again** only reloads the Order (never confirms); focus moves to the breadcrumb link, and **Confirm order** is hidden until the reload settles so a late reload cannot overwrite a confirm.
- Not found (a malformed id, with no request, or a `404`): `h1` "Order not found" (focused) and "This order can’t be found.". Loading: `h1` "Order details" and a status line; a load failure shows a focused alert and **Try again**.

## Design deviations

The design's separate back link is the breadcrumb's Orders link. Stale and went-through notices use `role="alert"` through `Alert`'s `role` override.

## Ticket 35

The `payment` slot of `OrderContent` is now the Payment disclosure followed by [`RefundSection`](RefundSection.tsx.md). Review refund is primary only when the header and the Manual review card show none (status not Placed, Confirmed or Failed delivery, not a Delivered Order showing **Record cash collected**, and no manual review). `refunded(outcome)` applies a finished review like `collected`; `refundApproved` and `refundRejected` are announced in the polite status region ("Refund approved.", "Refund request rejected.") and `refundWentThrough` is the success alert "Your decision went through." after a lost answer (A9).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md) (U-F3); browser specs `staffOrders*.spec.ts` ([ticket-34-e2e.md](../../ticket-34-e2e.md)).

## Ticket 45 guest password section

A guest Order's detail (`order.guestAccess` present) renders [`GuestPasswordSection`](GuestPasswordSection.tsx.md) after the Order cards; an account Order has none. The section's `onClosed(change)` reloads the detail only after its dialog has closed (`none` does nothing): `reload` clears the notice and reloads, `stale` also shows "The password changed meanwhile. Review the order before regenerating." (`role=alert`, focused). The reload therefore never unmounts a password still on screen.

## Ticket 37 manual review

- Chips: status through `statusChipClass` and the review chip for every state except not-required (Review pending, Approved, Rejected).
- While the review is pending and the Order is Placed or Confirmed (D18), [`ManualReviewSection`](ManualReviewSection.tsx.md) renders before the Products card; it is hidden while a reload runs. **Approve** is the primary action only when **Confirm order** is not shown (a Confirmed Order), so the page keeps one primary action.
- Outcomes from the section: "Order approved." / "Order rejected and cancelled." (text set in one `role=status` region mounted empty with the Order, so it is announced while the heading takes focus), the stale notice, "Your decision went through." (`role=alert`, focused) or the failure alert with **Try again** (reload only). A rejected Order is Cancelled: no card and no Confirm order.
- **History** uses `staffOrderTimeline`: "Approved · {time} · {actor}", "Rejected · {time} · {actor}" followed by the reason as written (`.review-reason`, line breaks kept), and "Cancelled · {time} · {actor}".

## Ticket 40 dispatch

- One header primary action by status: **Confirm order** (Placed), **Mark ready for delivery** (Confirmed, from [`DispatchSection`](DispatchSection.tsx.md)), none otherwise. Both are hidden while a **Try again** reload runs.
- The **Manual review** card also shows on a pending Ready Order; **Approve** is primary only when the header shows no primary action (Ready, not Placed or Confirmed).
- The **Delivery person** card sits after the products card and before the disclosures, on a Confirmed Order or once someone is assigned.
- A dispatch command starting (`onStart`) clears the notice and failure, so a second identical outcome is a text change that is announced and moves focus to the heading again.
- Outcomes: `ready` and `changed` are told in the page's persistent polite status region while focus moves to the heading; `dispatchWentThrough` and the shared `stale` are urgent alerts.
- **History** adds "Ready for delivery · time · actor (to person)" (a deleted assignee reads "a former user"), "Delivery person changed to … · time · actor" for later assignments and "Out for delivery · time · actor".

Verified by [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md) and [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md).

## Ticket 41

- The header shows [`FailedDeliveryActions`](DispatchSection.tsx.md) on a Failed delivery Order (**Arrange retry** primary, **Record return** secondary) and no outcome control on Out for delivery, Delivered or Returned.
- Notices `retried`, `returned` and `failedRecorded` are told in the polite status region with focus on the heading. The status chip uses `statusChipClass` (Failed delivery danger, Delivered success, Returned neutral).
- **History** adds "Delivery failed · time · actor — “note”", "Delivered · time · actor" and "Returned · time · actor"; a retry reads as another "Out for delivery" line.

Verified by [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md) and [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md).

## Ticket 52 customer messages

- `useCustomerMessages` (from [`CustomerMessages`](CustomerMessages.tsx.md)) reads the Order's customer messages once the detail has loaded and again whenever `order.version` changes. A failed read leaves the rest of the page alone; the section shows the error and **Try again**.
- `FollowUpAlert` (warn, polite, no focus) sits under the page's notices while a message is not delivered or may not have arrived and is not followed up. A `404` from its **Mark followed up** shows the not-found view. The collapsed **Customer messages** disclosure sits after Payment and before History.
- The page's one primary action is unchanged; **Mark followed up** is secondary.

Verified by [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md) and [`tests/CustomerMessages.test.tsx`](../../tests/CustomerMessages.test.tsx.md).

## Ticket 42

- The header shows `RecordCollectionAction` only for a Delivered Order whose `payment.state` is `NOT_COLLECTED`, and not while a reload runs. `OrderContent` takes a `payment` slot (like `dispatch`) holding `PaymentDetails` (`locked` while reloading), replacing the static Payment disclosure.
- `Notice` and `PoliteNotice` gain `collectionRecorded` ("Cash collection recorded.") and `collectionVoided` ("Collection voided."): told in the polite status region while focus moves to the heading. `collected(outcome)` stores a finished collection command's order, notice and failure: a failure stays in the dialog, except a failed reload after a `409`, which shows the page alert with **Try again**. A `dispatchWentThrough` or `stale` outcome shows the existing alerts.

See [`CollectionSection`](CollectionSection.tsx.md). Verified by [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md) and [`tests/CollectionSection.test.tsx`](../../tests/CollectionSection.test.tsx.md).
## Ticket 38

Shows the secondary **Cancel order** ([`CancelOrderAction`](CancelOrderAction.tsx.md)) beside the primary action while the Order is Placed, Confirmed or Ready for delivery (hidden while a reload runs). Its outcomes add the polite notice `staffOrders.cancelOrder.cancelled` and the notice `staffOrders.cancelOrder.wentThrough`; the stale notice is reused. History shows `CANCELLED_BY_CUSTOMER` ("Cancelled by the customer · time") for a self-service entry and `CANCELLED_NOTE` (time, actor, reason) for a staff cancellation; a rejection's entry keeps `CANCELLED`. The Review pending chip is not shown on a Cancelled Order (D16).


## Ticket 39

The header shows the secondary **Reduce or remove** ([`ReviseOrderAction`](ReviseOrderAction.tsx.md)) before **Cancel order** on a Placed, Confirmed or Ready Order that holds fewer than 20 revisions. Its outcomes: "Order revised." in the polite status region, "Your revision went through." as an alert, and the existing stale notice. The Contents card (`ContentsCard`) is unchanged for revision 1; from revision 2 it has **Current (vN)** and **Original** tabs (`role="tablist"`, roving tabindex, Arrow, Home and End keys), a struck-through removed line with a **Removed** chip and "{from} → {to}" on a lowered line, and totals Original order value, Delivery fee (fixed) and Current total. The card is keyed by `revision`, so a new revision shows the Current tab again. History lists each revision as "Revision vN: reduced …; removed … · time · actor" (changes joined by `historyEntry.changeSeparator`) with a separate "Agreement: note" line.

Merge with Ticket 38 (2026-12-13): the notices cover both the cancel (`cancelled`, `cancelWentThrough`) and the refund decisions; the header's **Cancel order** stays secondary, and **Review refund** is primary only on a Delivered or Returned Order with no other primary action, so the page keeps one primary action.

## Ticket 36

The notices gain `refundRecorded` (polite "Refund recorded.") and `refundRecordWentThrough` (urgent success alert "Your refund record went through.") for the refund record. Verified by [`tests/RefundSection.test.tsx`](../../tests/RefundSection.test.tsx.md).

## Ticket 43

Plan section 10.1 (C13). The header row now also shows while the Order is Out for delivery or Failed delivery (and not reloading): **Record cancellation request** ([`CancellationRequestAction`](CancellationRequestAction.tsx.md)) while there is no request (after **Arrange retry** and **Record return** on a Failed Order), and **Record return** alone on an Out Order with a request. The **Cancellation request** card follows the follow-up alert. Polite notices `requestRecorded` and `noteAdded` use the status region and focus the heading; `requestWentThrough` and `noteWentThrough` are urgent success alerts; the stale notice is reused. The card receives `request` as its own prop and `locked={reloading}`, so **Add coordination note** is hidden while a **Try again** reload runs. Verified by [`CancellationRequestAction.test.tsx`](../../tests/CancellationRequestAction.test.tsx.md) (U-F2, U-F3).
