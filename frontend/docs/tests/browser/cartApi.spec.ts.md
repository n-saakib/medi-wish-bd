# `tests/browser/cartApi.spec.ts`

Source: [`../../../tests/browser/cartApi.spec.ts`](../../../tests/browser/cartApi.spec.ts)

Ticket 23 **E2E-23-05**: the `POST /api/cart/quote` contract through the real jar and PostgreSQL (plan §4.1–4.2, E4, E14, V5).

- Exact success shape for a Discounted line (upper-case id echoed in lower case), a plain `Box of 50 strips` line at quantity 3, a deactivated and an unknown Product (explicit nulls); literal prices and totals; `pricedOn` is today in Dhaka; product and price equal the public category card and `GET /api/products/{id}/price`; no staff field or id.
- An empty `lines` array gives a zero summary.
- Anonymous, Admin, invalid-bearer and Customer callers get the same body and no cookie (`@cross-03-23`).
- `@security`: a `price`/`seenPrice` or unknown key, bad JSON, wrong types, quantities 0/100/`2.0`/`99.0`/`1e2`/`2147483648`/`4294967297`/huge, 51 lines and duplicate ids (also by case) answer the bounded 400 without echo; a 50-line body and an exactly 16 KiB body are read, 16 KiB + 1 is refused; `text/plain` answers 415.
- Only POST is open: CORS preflight from the site origin is allowed; GET/HEAD answer 401 with `WWW-Authenticate: Bearer`; PUT/DELETE/PATCH answer 403 `ACCESS_DENIED` without a challenge.

Tags: `@t23`, `@t23-T5`, `@t23-api`. Written test-first on 2026-12-04: until T4 every POST answers 403 from the CSRF filter, so each test fails on its first status assertion.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
