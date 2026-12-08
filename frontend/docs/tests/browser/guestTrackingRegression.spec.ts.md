# `tests/browser/guestTrackingRegression.spec.ts`

Source: [`../../../tests/browser/guestTrackingRegression.spec.ts`](../../../tests/browser/guestTrackingRegression.spec.ts)

Ticket 30 regression cases:

- **E2E-30-10 (R1):** the placement key alone (a replayed placement body, the placement id at the lookup and read routes) retrieves no password, no Order details and no other Order.
- **E2E-30-15:** access is checked against the current credential version: `bumpCredentialVersion` revokes an open view (`401 AUTHENTICATION_REQUIRED`, the notice); `rotateGuestCredential` simulates regeneration, after which the old password fails and the new one opens.
- **E2E-30-16:** credentials and Order data stay out of URLs, history, web storage, IndexedDB, Cache Storage, titles, console, the server-rendered HTML (`serverHtml`, a JavaScript-disabled context) and the API log slice (positive control: the correlated status line).
- **E2E-30-17:** a held or lost lookup, read or end (`holdNext`, `loseFirstResponse`) shows the loading status and the retry alert, keeps the fields and recovers (after the lost lookup the routes are removed, so the retry's `Set-Cookie` is visible); a double submit sends one lookup.

Tags: `@t30`, `@t30-T6`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
