# `guestHelpers.test.ts`

Source: [`../../tests/guestHelpers.test.ts`](../../tests/guestHelpers.test.ts)

Unit checks of the guest browser helpers whose failure would let a defect or a leak pass, with no running application or PostgreSQL (one file-wide `node:child_process` mock; the describes that read SQL stub the run schema and loopback variables, so `TEST_DB_HOST` and `TEST_DB_PORT` are set). One top-level `describe` per helper:

- [`guestOrdersSupport.ts`](browser/guestOrdersSupport.ts.md): `expectGuestPage` order, counts, filter and refusals; a private answer without a password verifier, caching or a cookie; the search request body, matcher and waiter.
- [`guestPasswordEmailSupport.ts`](browser/guestPasswordEmailSupport.ts.md): the request matchers, send answers and bodies, `withGuestEmailOption` restoring the setting, and the capture and database readers.
- [`guestPasswordSupport.ts`](browser/guestPasswordSupport.ts.md): the once-only regeneration answer (never printing the password), its error envelope, the guest access detail, the command matcher and body, and readers that return counts, versions and booleans only.
- [`guestTrackingSupport.ts`](browser/guestTrackingSupport.ts.md): the tracked Order and opened answers, the access cookie, the request matchers, the database helpers' argument guards and `browserStoreText`.

Run with `npx vitest run --project unit tests/guestHelpers.test.ts`.
