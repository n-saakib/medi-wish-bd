# `tests/staffGuestOrders.test.ts`

Source: [`tests/staffGuestOrders.test.ts`](../../tests/staffGuestOrders.test.ts)

## Purpose

Ticket 44 U-F1: [`staffGuestOrders.ts`](../src/lib/staffGuestOrders.ts.md). Covers `normalizeGuestMobile` (accepted `+880`, `880`, spaced and hyphenated forms; refused short, long, misplaced `+`, punctuation, non-ASCII, blank and over-32-character input), `formatGuestMobile`, the strict page projection (extra, missing or malformed keys, unknown status, bad mobile, total or Tracking Number, too many items), and `searchGuestOrders` (a `POST` whose body holds only the given filters and the page, no query string, an empty filter omitted, refused pages for another page number, a wrong item count, another mobile, a Tracking Number other than the filter, or a malformed body, and a bounded `403` error).

The unknown-status row uses `SHIPPED`. The accepted statuses come from the shared `isOrderStatus` and are proved in [`orders.test.ts`](orders.test.ts.md) (Ticket 69).
