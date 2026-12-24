# `tests/browser/privacy.spec.ts`

Source: [`../../../tests/browser/privacy.spec.ts`](../../../tests/browser/privacy.spec.ts)

## Purpose

The Ticket 03.02 T6 redaction check and the staff sign-in redaction check, on Chrome and Edge.

## Cases

**Customer.** Register, reload `/account`, sign out, sign in by email. The spec captures every access token sent and every refresh and CSRF value set by `Set-Cookie` (at least one of each is required), and snapshots storage after each step. The password, mobile, email and captured values must not appear in the API log, console, request and navigation URLs, or storage and history state; no IndexedDB database may exist.

**Staff** (`@t08`, `@t08-T5`). A registered User is granted ADMIN, signs out and signs in with the password, lands on `/staff`, reloads, then loads `/admin/users`. The password and every captured access token (at least one required) must not appear on the same surfaces. The staff and Admin documents loaded (exactly `/staff` and `/admin/users`) and a direct request to each must carry `Cache-Control: no-store`.

The API log must hold `HTTP response status=` events, so a scan cannot pass on an empty file. Failures report only the surface and a count.

## Not inspected

The disk cache, crash dumps, the operating system's or an extension's view of the page, and the API origin's HttpOnly refresh cookie (expected to hold the refresh value).
