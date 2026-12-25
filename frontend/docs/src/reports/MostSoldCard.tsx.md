# `src/reports/MostSoldCard.tsx`

Source: [source](../../../src/reports/MostSoldCard.tsx).

## Purpose

The Ticket 49 Most Sold card of `/staff/reports`: the nightly ranking the homepage shows, with units. A `section.card` labelled by its `h2#most-sold-title`, rendered by [`ReportsView`](ReportsView.tsx.md) below the totals.

## Behavior

- `MostSoldCard()` reads [`loadStaffMostSold`](../lib/mostSold.ts.md) once when it appears and again only when **Retry** is pressed. The Reports refresh, the period and Refresh never call it; a Customer is redirected before the card exists.
- Header: "Most Sold", the design's subtitle "rolling 30 days · nightly · delivered, paid, kept" and, once calculated, "Calculated {date time} · orders placed {from} – {to} · Asia/Dhaka".
- Table with `<th scope="col">` headers `#`, Product, Sale unit, Units; rows in API order, units grouped. A tie keeps the API order.
- States: a loading line; "Not calculated yet. Most Sold is calculated nightly." when never calculated; "No paid, delivered sales in this period." when calculated with no rows. A failed or malformed read is a danger alert inside the card with Retry; Retry hides the alert so the loading line (a `role="status"` region) shows until the answer arrives, while the Retry button stays mounted, unavailable through `aria-disabled` and `aria-busy` (a press does nothing), so the focus it holds is not lost. It is not `disabled`: Chrome, Edge and jsdom 31 move focus to the page at the next rendered frame when the focused button is disabled (Ticket 76); a repeated failure shows the alert again and enables Retry. A `403` shows `errors.accessDenied` without Retry. Neither alert takes focus (the Report keeps page-level focus). A `401` ends the session through `authenticatedFetch`. Answers that arrive after the card is removed are ignored.
- No link, export or customer data. All copy is in `staffReports.mostSold.*`.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged. Displayed numbers also go through `useFormatter().number(…, { useGrouping: false })`, so Bangla shows Bengali digits; English output is unchanged.

## Verification

[`MostSoldCard.test.tsx`](../../tests/MostSoldCard.test.tsx.md), the Reports cases in [`ReportsView.test.tsx`](../../tests/ReportsView.test.tsx.md) and [ticket-49-e2e.md](../../ticket-49-e2e.md).
