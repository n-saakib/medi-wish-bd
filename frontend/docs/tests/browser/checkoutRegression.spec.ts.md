# `tests/browser/checkoutRegression.spec.ts`

Source: [`../../../tests/browser/checkoutRegression.spec.ts`](../../../tests/browser/checkoutRegression.spec.ts)

Ticket 25 T6 regression **E2E-25-10**, guest password display hygiene: the placement answer and the `/checkout` document are `no-store`; **Copy** hands the password to a stubbed clipboard; after **Continue shopping** and Back, and after a reload, no password or Tracking Number shows; a lost answer replays on **Try again** with `200`, the same Order and no password. No form of either password, nor the binding cookie value, appears in web storage writes, IndexedDB, request URLs or bodies, console output or the API log; `history.state`, the URL and live web storage are sampled on the entry that showed the password, on `/` after leaving it, right after Back to it and at the end; other cookies' values are scanned for the passwords. Secrets are compared through a boolean helper, so no report prints them.

Tags: `@t25`, `@t25-T6`, `@regression`, `@security`, `@recovery`. Written test-first on 2026-12-06: fails at its first positive control, `/cart` has no **Checkout** link.
