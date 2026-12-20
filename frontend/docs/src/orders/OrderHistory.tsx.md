# `src/orders/OrderHistory.tsx`

Source: [`src/orders/OrderHistory.tsx`](../../../src/orders/OrderHistory.tsx)

## Purpose and behavior

`OrderHistory()` is the `/account/orders` body (Ticket 33 plan §7.2, `agent-docs/ui-design/account-orders.html`): the signed-in account's Orders, newest first, 20 per page, read through [`loadOrderPage`](../lib/orders.ts.md).

- Guarded by `useSessionRedirect('account')` (signed out → `/sign-in`); "Loading your orders…" while the session restores. The list is keyed by `session.generation`, so a session change starts it again and discards late answers.
- `h1` "My orders" (`tabIndex=-1`), then one card with a table: a screen-reader caption and column headers (Order, Status, Total). The header row stays in table layout (`thead.table-head-hidden`, no padding or border) and only each `th`'s label is `.sr-only`, so the cells remain column headers in the accessibility tree; an `.sr-only` `thead` would be laid out as a block. Each row: the Tracking Number as an `a.orders-link` to `/account/orders/{id}` with the Asia/Dhaka date and time under it, a `chip-info` status chip with text ("Placed"), and the total (`formatTaka`).
- The pager (`Page {page} of {pages}`, **Previous**/**Next**) shows only when there is more than one page. The page number lives only in component state (D13: a reload or returning from details shows page 1). While a page loads, the rows and pager stay mounted and enabled; Previous is disabled only on the first page and Next only on the last. Only the answer for the page asked for last is shown (the effect's cleanup drops older answers), and [`usePagerFocus`](../shell/usePagerFocus.ts.md) keeps focus in the pager.
- Empty history: `h2` "No orders yet" and the primary **Start shopping** (`/`), the page's only primary action. A failed load or page turn: a focused danger alert with **Try again** beside it (not inside), which moves focus to the `h1` (it stays mounted while the button unmounts) and reloads the same page.
- Ticket 30: below the list or the empty state (not while loading or failed), the small muted line "Ordered as a guest? **Track it here**" links to `/track` (`orders.guestPrompt`, `account-orders.html`).
- Not built (design deviations, plan 7.6): the account side navigation; the date line also shows the time.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/OrderHistory.test.tsx`](../../tests/OrderHistory.test.tsx.md) (U-F2); browser specs `accountOrders*.spec.ts` ([ticket-33-e2e.md](../../ticket-33-e2e.md)).

## Ticket 37

A rejected Order shows only the **Cancelled** chip (`chip-danger`, via `orderStatusChipClass`); no reason, review or approval wording is shown (OQ4) and there is no action.
