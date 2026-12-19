# `src/account/AccountClosure.tsx`

Source: [`src/account/AccountClosure.tsx`](../../../src/account/AccountClosure.tsx)

## Purpose and export

`AccountClosure()` is the `/account/closure` page content (Ticket 46, design `account-closure.html`). It uses the `account` session guard, discards its state when the session generation changes, and reads the progress with `loadClosure`.

## Observable behavior

- **Active account.** One card with the title, three bullets (no new orders, the open orders and refunds count as an ICU plural, and from Ticket 47 `closure.deletion`: "We delete your profile, addresses and cart straight away." for 0 open items, otherwise "When they finish, we delete your profile, addresses and cart."), a labelled Password field (`current-password`, `maxLength` 128) and the one danger button **Close my account**.
- **Empty or whitespace-only password.** No request is sent; the field shows `closure.passwordRequired` (`aria-invalid`, `aria-describedby`; the error text is a `role="alert"` live region so it is announced while focus stays in the field) and takes focus. Typing clears the error. The submitted value is never trimmed.
- **Submit.** One request at a time; the button is disabled with `Closing your account...` and the field is read-only. A wrong password shows `closure.passwordInvalid` on the field. Any other failure shows the existing `errors` message of `errorMessageKey` (`tooManyAttempts` for `429`, `checkDetails`, `accessDenied`, otherwise `genericError`) on the field, keeps the typed password and re-enables the button.
- **Closing.** After success, when the page loads closing, or after a stale form's `409 ACCOUNT_CLOSING` (the page re-reads the progress, with no error), the card shows only the warning (clock icon) "Closing when N open items finish." with **View them** (`.closure-open-link`, a 44 px target) to `/account/orders` when N > 0. The warning takes focus. After a request or a `409`, the account cart store reloads so the cart becomes read-only at once.
- **Closed (Ticket 47).** A request with nothing open completes the closure and answers `CLOSED`. All three places that receive a view (the submit answer, the re-read after a stale form's `409` and the first load) pass it through one `receive` handler: a `CLOSED` view calls `signOut({ notice: 'accountClosed' })` and is never stored, so no closing warning, form or cart reload is shown. The session ends locally even if the logout call fails, and the visitor lands on `/` with the `home.accountClosed` status ([`SignOutNotice`](../auth/SignOutNotice.tsx.md)). A lost `CLOSED` answer needs no special code: the retry is `401` and the provider's expired-session path runs.
- **Load failure.** A danger alert with **Try again**; a `403` shows `errors.accessDenied` with no form and no retry. A `401` after one refresh expires the session (the provider redirects to sign-in).

## Reasoning

The server owns the state, so the page trusts only the view it reads. The profile, address book, cart and checkout already turn read-only on `ACCOUNT_CLOSING`; this page adds no second source of truth. A closing account whose last item finishes is completed by the server's sweep, and its next request is `401`.

## Verification

[`AccountClosure.test.tsx`](../../tests/AccountClosure.test.tsx.md) (U-F2); the Ticket 46 browser specs.
