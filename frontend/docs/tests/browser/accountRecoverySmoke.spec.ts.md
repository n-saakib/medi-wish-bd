# `tests/browser/accountRecoverySmoke.spec.ts`

Source: [`../../../tests/browser/accountRecoverySmoke.spec.ts`](../../../tests/browser/accountRecoverySmoke.spec.ts)

Ticket 07 T7 smoke, **E2E-07-30**: an API-registered Customer and an Admin signed in through the pages; the Admin records a confirmed check on the Account recovery card and reads the code from the issued view; in a fresh context `/recover-access` marks a malformed code (`ABCD-EFGH-JKU1`, a `U`) as a field error (`expectFieldError`: `aria-invalid` and a linked message) without sending a request, then completes with the code; the new password signs in to `/account`. A Customer token on the Admin check `POST` answers `403 ACCESS_DENIED` (`expectRecoveryError`, which never prints the body). Running on the `chrome` and `msedge` projects makes it the compatibility gate.

Tags: `@t07`, `@t07-T7`, `@smoke`. Written test-first on 2026-12-06: fails on the missing Account recovery card. Not run yet.
