# `src/orders/OrderProgress.tsx`

Source: [`src/orders/OrderProgress.tsx`](../../../src/orders/OrderProgress.tsx)

## Purpose and behavior

`OrderProgress({ status })` is the customer's five-step tracker (Ticket 41 plan D21, 10.3; design `agent-docs/ui-design/order-detail.html`): Placed, Confirmed, Ready, On the way, Delivered. It renders a `section.card.card-pad` named "Progress" (`orders.progress.label`) around `ol.progress` (with an explicit `role="list"`, as WebKit drops list semantics from a list styled `list-style: none`) with one `li.progress-step` per step. The states come from [`progressSteps`](../lib/orders.ts.md): done steps carry `is-done` and a check dot, the current one `is-current` and `aria-current="step"`; each done or current step has a visually hidden "done" or "current" word (`.sr-only`), so state is not shown by colour alone. Delivered has five done steps and no current one; a failed attempt keeps step 4 current. It renders nothing for a Cancelled or Returned Order.

It is used only by `OrderSnapshot` in [`OrderDetail.tsx`](OrderDetail.tsx.md) (account detail and guest tracking), above the Products card; the history list shows the status chip only.

**Ticket 65.** Numbers shown here go through `useFormatter().number(…, { useGrouping: false })`, so Bangla shows Bengali digits; English output is unchanged.

## Verification

[`tests/OrderDetail.test.tsx`](../../tests/OrderDetail.test.tsx.md) and [`tests/GuestTracking.test.tsx`](../../tests/GuestTracking.test.tsx.md) (U-F2); browser helper `trackerUi`/`expectTracker` in [`deliveryOutcomeSupport.ts`](../../tests/browser/deliveryOutcomeSupport.ts.md).
