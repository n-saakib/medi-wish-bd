# `tests/browser/accountClosure.spec.ts`

Source: [`../../../tests/browser/accountClosure.spec.ts`](../../../tests/browser/accountClosure.spec.ts)

## Purpose

Account closure (Tickets 46 and 47) in the real browser against the packaged API and PostgreSQL: asking to close, the closing state of the account pages, the immediate closure, the completion by the sweep, and keyboard and layout. Tags `@t46` or `@t47`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-46-01, `@smoke` | both | A Customer with open Orders: ghost Close account link, three bullets with the open count; a wrong password refused on the field that only adds its audit row; the right one answers `200` `no-store` and focuses the closing warning; reload; **View them** lists four unchanged Orders; profile, addresses, cart and checkout are read-only; SQL shows only state and request time changed; a cancellation lowers the open count and keeps the request time; no password, mobile, email, address or Tracking Number in URLs, titles, storage or console. |
| E2E-46-03 | Chrome | A checkout opened in a second session before the request answers `409 ACCOUNT_CLOSING` on **Place order**, stays closing after reload, and no Order is created. |
| E2E-47-01, `@smoke` | both | Nothing open: closed at once; home page with the focused notice, signed out, header cart count 0 before any full page load; the notice is not repeated; account pages redirect to sign-in; sign-in refused; SQL: removals done, sessions revoked, no outbox row; no private value in URLs, titles, storage or console. |
| E2E-47-02, `@t47-sweep` | Chrome | A closing account waits on a pending refund and an uncollected Order with everything kept (a control account proves a pass ran); after approval, refund record and collection the sweep closes it; the open tab and both reloads end on sign-in with no account data; the settled Order's evidence is unchanged and staff still open all three Orders. |
| E2E-46-21 | both | Open Orders, keyboard only: link, field, button and **View them** (amber ring, 44 px), required and wrong-password errors linked to the field, focused closing warning, closing pages with no overflow at 375 and 1280 px. |
| E2E-47-21 | both | Nothing open, keyboard only: the deletion bullet is read before field and button; focused closed notice; the sign-in refusal is an alert; a retained Order in the staff detail; 375 and 1280 px. |

## Data and limits

- Every case makes its own Customers through the API ([`accountClosureSupport.ts`](accountClosureSupport.ts.md)).
- E2E-47-02 runs only with `MEDI_WISH_TEST_CLOSURE_SWEEP` set (for example `PT1S`); the normal run skips it and keeps the sweep off. It refuses to pass across an Asia/Dhaka midnight.
- Blockers, removed and retained data, revoked sessions, `no-store` on every answer and the API logs are proved by the backend tests; the browser checks only what a page shows or stores.
