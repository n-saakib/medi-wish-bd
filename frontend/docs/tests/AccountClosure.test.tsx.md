# `tests/AccountClosure.test.tsx`

Source: [`tests/AccountClosure.test.tsx`](../../tests/AccountClosure.test.tsx)

## Purpose

Mounted jsdom tests (Ticket 46 U-F2) for [`AccountClosure`](../src/account/AccountClosure.tsx.md) with an injected session source whose `authenticatedFetch` routes `GET` and `POST` of the closure route, the router mocked and `reloadAccountCart` replaced by a spy.

## Coverage

- Checking status, then the three bullets, the labelled `current-password` field with `maxLength` 128 and the danger button; the plural copy for 0, 1 and several open items.
- Empty and whitespace-only passwords send nothing, show `closure.passwordRequired` on the field with focus and clear on input.
- The untrimmed password is sent once; the held request disables the button and makes the field read-only; success replaces the form with the focused warning, shows **View them** (class `closure-open-link`) only when items are open and reloads the cart once.
- A page that loads closing shows the warning without a form or a cart reload.
- A wrong password, `429`, `500`, a lost answer, `400 INVALID_REQUEST` and `403` show their message on the field (the `role="alert"` error element `closure-password-error`), keep the password and re-enable the button; a `401` hands over to the session.
- A retry after a lost answer that gets `409 ACCOUNT_CLOSING` re-reads and shows the warning without an error (one cart reload); a failed re-read shows the field error.
- Load failure shows the alert with **Try again**; `403` shows access denied without a form or retry; a signed-out visitor sends no request and is redirected.
