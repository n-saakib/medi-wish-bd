# Guest Order browser-helper unit tests

Source: [`../../tests/guestOrdersSupport.test.ts`](../../tests/guestOrdersSupport.test.ts)

`tests/guestOrdersSupport.test.ts` checks the Ticket 44 helpers in [`tests/browser/guestOrdersSupport.ts`](browser/guestOrdersSupport.ts.md) whose failure would let a defect or a leak pass, without a running application or PostgreSQL:

- **Contract:** sorted key lists with no forbidden key, routes and page size.
- **`formatMobile`:** `01711000000` becomes `+880 1711-000000`; anything but 11 digits throws.
- **`expectGuestPage`:** newest-first ordering with id tie-breaks, the filter applied to every item, `totalItems` consistency, and refusals of a wrong page or size, an extra or missing key, a bad item and a nested forbidden key.
- **`expectGuestResponse`:** accepts a `200` with `no-store`, refuses caching, a cookie and a missing request id.
- **`expectSearchRequestBody`:** accepts the three keys, refuses others and non-JSON.
- **API client and matcher:** the client posts exactly the given body with an optional Bearer token and content type; `staffDetailVersion` reads the detail version; `isGuestSearchRequest` matches only the API search `POST`.

Ticket 37 (2026-12-09): the bad-item case uses status `SHIPPED`, because `CANCELLED` is now a valid staff status (`staffOrderStatuses`).
