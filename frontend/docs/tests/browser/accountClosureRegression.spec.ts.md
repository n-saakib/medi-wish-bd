# `browser/accountClosureRegression.spec.ts`

Source: [`../../../tests/browser/accountClosureRegression.spec.ts`](../../../tests/browser/accountClosureRegression.spec.ts)

**E2E-46-10 to E2E-46-13** (`@t46`, `@t46-T6`). 10: a guest cart is not merged into a closing account (`409 ACCOUNT_CLOSING`, saved lines read-only, checkout blocked) and an older session's account placement (posted with the token of a session that predates the request, as API-46-03) is refused with no row written. 11: recovery (Ticket 07) revokes S1 (its refresh is refused and no session of K is left, not an access-token probe) and keeps the closing state, the request time at microsecond precision and the audit rows, and the Order detail stays readable with **Cancel order** still offered. 12: a held double press sends one request; a lost answer shows the generic error on the field with the typed password kept and the button enabled, then a second press answers `409` and shows closing with one stored time; a second session's open form is refused and shows the first time; a failed first read shows the load error and **Try again**. 13: no password (storage included), mobile, email, saved or typed address line or Tracking Number reaches a URL, title, storage, console or the API log slice (taken from a byte offset), over all five pages of the three sessions (fresh K, S1 and S2's checkout, profile and address tabs), and every closure answer is `no-store`.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../../ticket-46-e2e.md)).

Ticket 47 change: E2E-46-12 (a, b, c) and E2E-46-13 place one Order for K first, so each closure request still ends `CLOSURE_REQUESTED` with `openItems: 1`; step (d) is unchanged. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).
