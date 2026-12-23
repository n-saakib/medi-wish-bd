# `tests/browser/guestOrdersSupport.ts`

Source: [`../../../tests/browser/guestOrdersSupport.ts`](../../../tests/browser/guestOrdersSupport.ts)

Shared helpers of the Ticket 44 guest Order lookup specs ([`ticket-44-e2e.md`](../../ticket-44-e2e.md)); not a spec. Independent of production code, so a contract drift fails here. It builds on `checkoutSupport.ts`, `cartSupport.ts`, `catalogSupport.ts`, `staffOrdersSupport.ts`, `accountRecoverySupport.ts` (`RequestMatch`) and `testApi.ts`.

- **Contract:** `guestOrderRoutes` (`POST /api/staff/guest-orders/search`, page `/staff/guest-orders`), `guestOrdersPageSize` (20), `forbiddenGuestKeys` (guest binding and credential keys, placement and fingerprint, email, username, customer id, addresses) and `guestOrdersCopy` (the fixed copy: headings, labels **Checkout mobile** and **Tracking Number**, **Filter**, **Clear**, the two notes, the empty state, **Try again**, columns, the two inline errors).
- **Checks (pure):** `formatMobile`; `expectGuestPage(body, { page, mobile?, trackingNumber? })` (exact keys, size 20, at most 20 items, newest first by instant then id, every item matching the filter, `totalItems` consistent, no forbidden key at any depth); `expectGuestResponse` adds `200`, `no-store`, `X-Request-ID` and no cookie; `expectSearchRequestBody` accepts only the keys `mobile`, `trackingNumber` and `page`.
- **API:** `guestOrdersApi(session).search`, `staffDetailVersion`, `seedGuestOrdersProduct` (a Category and an active Product, per test because the `actors` fixture is test-scoped), `placeGuestOrder` and `placeAccountOrder` (real checkout under a given mobile).
- **Requests and pages:** `isGuestSearchRequest` (a `RequestMatch` for `holdNext`), `guestSearchResponseWhere` (skips `401`), `guestOrdersLink`, and `guestOrdersUi(page)` (heading, labelled inputs, buttons, table, caption, headers, cells by the fixed column order, notes, empty, range, pager, alert, Try again, inline errors, live count, and `load`, `open`, `reload`, `filterBy`, `clearFilters`, `nextPage`, `previousPage`, `pagerFocused`; every loader waits for the search answer its action causes, checks it against that request's own filter and page, and waits until the table lists exactly that page in order).

Written test-first on 2026-12-08.
