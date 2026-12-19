# `tests/browser/catalogCacheRegression.spec.ts`

Source: [`../../../tests/browser/catalogCacheRegression.spec.ts`](../../../tests/browser/catalogCacheRegression.spec.ts)

Ticket 20 T6 regression and privacy cases, in file order (not Playwright `serial`). E2E-20-19 and 22 use the main site (3115); 20, 21, 23 and 24 use the cached site on 3118 behind the counting adapter.

- **E2E-20-19** (three tests): signed-in private API reads are never shareable (`api-private`); the version, search, price and four catalog reads are exactly `no-store` and images keep `public, max-age=60` (`api-public-fresh`); store, account, staff and admin documents are never shareable (`pages`).
- **E2E-20-20**: a Customer with a full name, mobile and saved address, and an Admin, sign in on 3118 and open the store pages and their private page; a guest, and a guest with JavaScript off, then get none of their data or `Bearer`. Each signed-in step waits for the signed-in header before the next navigation, so a navigation cannot abort a refresh-cookie rotation and end the session. Both signed-in contexts also send a synthetic cookie and `Authorization` to the site's Product pages; the case requires that the site received them and that the site sent no credentials to the API.
- **E2E-20-21**: after the same journey, only `categories`, `categoryPage`, `product` and `offers` reads carry `cv` (a claim about the site's server reads, which the adapter sees; browser-side price and search calls go straight to the API and are not checked here) (checked on the raw query, so a malformed `cv` on another path also fails), each well-formed with the API's generation; no credentials reach the API although the site received the probe credentials; no fetch-cache file is written.
- **E2E-20-22**: an open page keeps the price it shows, while the price route and search give the new price; after deactivation the price route is 404 and a reload is the 404 page. Annotates that AC3 placement re-reads belong to Tickets 23 and 25.
- **E2E-20-23**: `cv` in a browser URL is never forwarded; the key comes only from the API. Malformed values (`evil`, 30 nines) and a well-formed hostile key (the API's next version, `generation.version+1.businessDate`) are tried; before the hostile URL the version is bumped by SQL so the current key is cold (otherwise the warm entries answer with no upstream read to inspect); under the hostile URL every key the adapter sees equals the API's current key. A rename then shows on the plain URL, so no entry was filled under the future key.
- **E2E-20-24**: no new API log line exposes ids, names, `cv=`, `/api/` or `Bearer`; the site writes only the E9 WARN, once. Any Next `Failed to set fetch cache` line (which prints the URL and key) is attached as `next-fetch-cache-set-failures.txt`, not failed.

Tags: `@t20 @t20-T6 @regression @regression-r1-20`. Needs port 3118 free.

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). Titles and the comment say "five" cached reads; the allowed kinds and "every cached read is keyed" include `mostSold`.
