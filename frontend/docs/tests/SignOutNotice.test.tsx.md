# `tests/SignOutNotice.test.tsx`

Source: [`tests/SignOutNotice.test.tsx`](../../tests/SignOutNotice.test.tsx)

Ticket 47 U-F3: the home-page notice after an account closure. Nothing shows before a sign-out; after `signOut({ notice: 'accountClosed' })` a focused success status (`role="status"`, `alert alert-success`) shows `home.accountClosed` and no signed-out text, button or alert; the same message shows, with no retry, when the logout call failed; an ordinary sign-out still shows the signed-out text. The signed-out and error notices are covered with the account page in [`AccountSummary.test.ts`](AccountSummary.test.ts.md).

Red until production adds the `accountClosed` notice. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
