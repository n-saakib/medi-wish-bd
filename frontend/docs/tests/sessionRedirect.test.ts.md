# `tests/sessionRedirect.test.ts`

Source: [`tests/sessionRedirect.test.ts`](../../tests/sessionRedirect.test.ts)

Ticket 47 U-F3: where a page sends a visitor after an account closure completes. The `account` guard with notice `accountClosed` returns `/` (like `signedOut` and `signOutError`), not `/sign-in`; the other notices of the account guard are unchanged; `staff` and `delivery` guards still send to `/sign-in`; a `guest` page and a pending restore do not move; a signed-in visitor or a pending sign-out is never moved by the notice. The older rows stay in [`SessionProvider.test.ts`](SessionProvider.test.ts.md).

Red until `SessionNotice` has `accountClosed` and `sessionRedirect` handles it. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
