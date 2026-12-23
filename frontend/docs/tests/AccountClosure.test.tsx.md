# `tests/AccountClosure.test.tsx`

Source: [`tests/AccountClosure.test.tsx`](../../tests/AccountClosure.test.tsx)

## Purpose

Mounted jsdom tests (Ticket 46 U-F2) for [`AccountClosure`](../src/account/AccountClosure.tsx.md) with an injected session source whose `authenticatedFetch` routes `GET` and `POST` of the closure route, the router mocked and `reloadAccountCart` replaced by a spy.

## Coverage

- Checking status, then the three bullets, the labelled `current-password` field with `maxLength` 128 and the danger button; the open-work count and the third bullet for 0 and 1 open items (2 is in the first case).
- Empty and whitespace-only passwords send nothing, show `closure.passwordRequired` on the field with focus and clear on input.
- The untrimmed password is sent once; the held request disables the button and makes the field read-only; success replaces the form with the focused warning and its **View them** link (class `closure-open-link`) and reloads the cart once.
- A page that loads closing shows the warning without a form or a cart reload: for 0 open items without **View them**, for 1 with it.
- A wrong password and `429` show their message on the field (the `role="alert"` error element `closure-password-error`), keep the password and re-enable the button; a `401` hands over to the session.
- A retry after a lost answer that gets `409 ACCOUNT_CLOSING` re-reads and shows the warning without an error (one cart reload); a failed re-read shows the field error.
- Load failure shows the alert with **Try again**; `403` shows access denied without a form or retry; a signed-out visitor sends no request and is redirected.

## Ticket 47 (U-F2)

The third bullet is `closure.deletion` by open count (0: deleted straight away; 1 or more: deleted when they finish) and no longer says the account can not be changed. A loaded `CLOSURE_REQUESTED` view with 0 open items replaces the old zero-count submit row. New group: a `CLOSED` answer to the submit, a stale-form `409` re-read and a first load each call `signOut({ notice: 'accountClosed' })` once and leave the session notice `accountClosed` (read through a mounted `useSession` probe, so a plain `signOut()` that leaves `signedOut` fails; never `signOutError`), with no form, status, alert, password text or cart reload. For the submit the page stays empty while the logout is held, and the route goes to `/`, never `/sign-in`. A failing logout is covered in [`SessionProvider.test.ts`](SessionProvider.test.ts.md). Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
