# `src/orders/RefundPanel.tsx`

Source: [`src/orders/RefundPanel.tsx`](../../../src/orders/RefundPanel.tsx)

## Purpose and behavior

Ticket 35 (implementation plan 8.1, A6, A9): the customer's refund block under the products card of an Order, shared by the account Order details ([`OrderDetail`](OrderDetail.tsx.md)) and the guest tracked Order ([`GuestTracking`](GuestTracking.tsx.md)). It takes the Order's `payment`, a `gateway` (`submit(reason)` and `reload()`, each answering `found`, `notFound` or `noAccess`) and two callbacks, so the same component serves a Bearer session and a cookie session.

- Nothing renders while there is no request and `canRequestRefund` is false (an unpaid Order, or a paid one the server does not allow to ask). Otherwise one card holds one chip and the reasons: **Refund requested** (warn), **Refund approved · ৳X, not sent yet** (info) or **Refund not approved** (danger), the customer's "Your reason", the store's "Our reason" once rejected, and for an excess-cash request opened by a rejection the one line "Your earlier request was not approved: {reason}" (OD22). **Request a refund** is the only button, secondary, and appears only when `canRequestRefund` is true (also beside a rejection).
- The dialog asks for one required reason ("What went wrong?", `noteText` rules, 500 units) and no amount: the whole paid amount is asked for. **Submit** keeps its label while busy; while a request is in flight both buttons and Escape are inert.
- Success replaces the page's Order with the answer, focuses the new chip and says "Refund request sent." in a polite `role="status"` region that exists from the start. A `200` that carries another request than the text just sent (another state or another reason: a stale page meeting an excess-cash or approved request) is not success: the snapshot is replaced, the dialog closes and the page shows the urgent stale alert (`errors.staleUpdate`), so the customer knows the text was not stored (A9).
- A `409` or `404` rereads the Order through the gateway, closes the dialog and shows the stale alert (or the not found view / no access view when the reread says so); a `400` is a field error that keeps the text; a network failure, a server error or an unreadable answer keeps the dialog, the text and an enabled **Submit** with a danger `Alert` inside the dialog, because the server answers a repeat with the same request (D13).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/RefundPanel.test.tsx`](../../tests/RefundPanel.test.tsx.md) (Ticket 35 U-F2); browser specs `refunds*.spec.ts` ([ticket-35-e2e.md](../../ticket-35-e2e.md)).

## Ticket 36

A `REFUNDED` request shows one success chip "Refunded · ৳X" (replacing "Refund approved ... not sent yet") and the muted line "Sent on {date}" from `refundedOn`, under the customer's reason. **Request a refund** still follows `canRequestRefund`, so it appears beside a refunded request while paid cash is left. Verified by [`tests/RefundPanel.test.tsx`](../../tests/RefundPanel.test.tsx.md).
