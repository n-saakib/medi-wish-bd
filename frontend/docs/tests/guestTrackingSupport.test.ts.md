# Guest tracking browser-helper unit tests

Source: [`../../tests/guestTrackingSupport.test.ts`](../../tests/guestTrackingSupport.test.ts)

`tests/guestTrackingSupport.test.ts` checks the Ticket 30 browser helpers without a running application or PostgreSQL (`node:child_process` is mocked; `TEST_DB_HOST`/`TEST_DB_PORT` and the run schema are stubbed):

- The contract constants, sorted key lists and copy match plan §7.5.
- `expectTrackedOrder` accepts the stored snapshot and refuses an `id`, an extra or forbidden key and a changed line; `expectOpened` refuses a non-`204`, a body, a missing attribute or a `Max-Age`; `setCookies` parses the headers; `expectSameRefusal` refuses a differing message, a leaked value, a missing `no-store` and a cookie set on a refusal; `tokenPayload` decodes claims and refuses a malformed token.
- `trackingApi` sends the exact routes, CSRF header and content type; `accessCookie` picks the access cookie; the request matchers tell lookup, read and end apart.
- The SQL helpers send the exact statements, refuse a non-Tracking Number or missing schema before any SQL and fail when no row answers; `browserStoreText` collects the stores.

21 tests; run with `npx vitest run --project unit tests/guestTrackingSupport.test.ts`. Written test-first on 2026-12-08.

Ticket 38 (written test-first on 2026-12-13): the tracked fixture carries `cancellation`, the key list includes it, and a new case checks the expected option.

Ticket 39 (written test-first on 2026-12-13): cases for `quantities` on a revised guest Order.

## Ticket 35

The tracked Order key list and the sample body gain `payment`.

## Ticket 36

The tracked fixture's payment carries `refunded: '0.00'`.
