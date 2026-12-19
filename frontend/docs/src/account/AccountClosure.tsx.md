# `src/account/AccountClosure.tsx`

Source: [`src/account/AccountClosure.tsx`](../../../src/account/AccountClosure.tsx)

## Purpose and export

`AccountClosure()` is the `/account/closure` page content (Ticket 46, design `account-closure.html`). It uses the `account` session guard, discards its state when the session generation changes, and reads the progress with `loadClosure`.

## Observable behavior

- **Active account.** One card with the title, three bullets (no new orders, the open orders and refunds count as an ICU plural, profile and addresses read-only), a labelled Password field (`current-password`, `maxLength` 128) and the one danger button **Close my account**. The design's deletion bullet is not shown: nothing is deleted in this ticket.
- **Empty or whitespace-only password.** No request is sent; the field shows `closure.passwordRequired` (`aria-invalid`, `aria-describedby`; the error text is a `role="alert"` live region so it is announced while focus stays in the field) and takes focus. Typing clears the error. The submitted value is never trimmed.
- **Submit.** One request at a time; the button is disabled with `Closing your account...` and the field is read-only. A wrong password shows `closure.passwordInvalid` on the field. Any other failure shows the existing `errors` message of `errorMessageKey` (`tooManyAttempts` for `429`, `checkDetails`, `accessDenied`, otherwise `genericError`) on the field, keeps the typed password and re-enables the button.
- **Closing.** After success, when the page loads closing, or after a stale form's `409 ACCOUNT_CLOSING` (the page re-reads the progress, with no error), the card shows only the warning (clock icon) "Closing when N open items finish." with **View them** (`.closure-open-link`, a 44 px target) to `/account/orders` when N > 0. The warning takes focus. After a request or a `409`, the account cart store reloads so the cart becomes read-only at once.
- **Load failure.** A danger alert with **Try again**; a `403` shows `errors.accessDenied` with no form and no retry. A `401` after one refresh expires the session (the provider redirects to sign-in).

## Reasoning

The server owns the state, so the page trusts only the view it reads. The profile, address book, cart and checkout already turn read-only on `ACCOUNT_CLOSING`; this page adds no second source of truth.

## Verification

[`AccountClosure.test.tsx`](../../tests/AccountClosure.test.tsx.md) (U-F2); the Ticket 46 browser specs.
