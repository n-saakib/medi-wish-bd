# `tests/staffGuestOrders.test.ts`

Source: [`tests/staffGuestOrders.test.ts`](../../tests/staffGuestOrders.test.ts)

## Purpose

Ticket 44 U-F1: [`staffGuestOrders.ts`](../src/lib/staffGuestOrders.ts.md). Covers `normalizeGuestMobile` (accepted `+880`, `880`, spaced and hyphenated forms; refused short, long, misplaced `+`, punctuation, non-ASCII, blank and over-32-character input), `formatGuestMobile`, the strict page projection (extra, missing or malformed keys, unknown status, bad mobile, total or Tracking Number, too many items), and `searchGuestOrders` (a `POST` whose body holds only the given filters and the page, no query string, an empty filter omitted, refused pages for another page number, a wrong item count, another mobile, a Tracking Number other than the filter, a page other than the requested one or a malformed body, and bounded `400`, `403` and `500` errors).

**Ticket 37 (U-F4).** A `CANCELLED` guest item is accepted; the unknown-status fixture uses `SHIPPED`.

## Ticket 41

Ticket 41 U-F1: the staff guest search accepts `FAILED_DELIVERY`, `DELIVERED` and `RETURNED`.
