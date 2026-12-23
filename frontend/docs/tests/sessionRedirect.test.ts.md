# `tests/sessionRedirect.test.ts`

Source: [`tests/sessionRedirect.test.ts`](../../tests/sessionRedirect.test.ts)

Ticket 47 U-F3: where a page sends a visitor after an account closure completes. The `account` guard with notice `accountClosed` returns `/`, not `/sign-in`; the `staff` guard still sends to `/sign-in`; a `guest` page and a pending restore do not move; a signed-in visitor is never moved by the notice. The other notices and the pending sign-out are covered in [`SessionProvider.test.ts`](SessionProvider.test.ts.md).

Red until `SessionNotice` has `accountClosed` and `sessionRedirect` handles it. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
