# `src/auth/AccountRecoveryForm.tsx`

Source: [source](<../../../src/auth/AccountRecoveryForm.tsx>).

## Purpose

The public `/recover-access` form (plan §4.8, `agent-docs/ui-design/forgot-password.html` adapted to support-assisted recovery): a Customer enters their username, the recovery code support gave them and a new password.

## Observable behavior

- Signed-in visitors are sent to their area by `useSessionRedirect('guest')`.
- The form posts natively (`method="post"`, so nothing reaches the URL before hydration) and uses `noValidate`, so every refused field is named at once: a blank username, a code that does not normalize to 12 symbols (spaces, `-`, lower case and `O`/`I`/`L` look-alikes are accepted) and a new password that is blank or outside 6–30 characters. Errors sit under their fields, the password error replaces its hint, and the first refused field is focused. Nothing is sent.
- The new-password field has no `maxlength`. A value longer than 30 characters (typed, pasted or filled by a password manager) is cleared at once and `passwordTooLong` is shown as an alert, because focus stays in the field; a longer password is never cut silently (owner decision 2026-12-06).
- It sends the trimmed username, the normalized code and the password through [`completeAccountRecovery`](../lib/accountRecovery.ts.md). The button reads `Changing…` and a second submit is ignored while sending.
- `RECOVERY_CODE_INVALID` is a field error under the code with `role="alert"` (focus may already be in the code field, so the focus move alone would announce nothing); the code is cleared and focused. Client-check errors stay plain field errors, as in `RegistrationForm`. Other failures are one focused danger alert with the shared `errors` copy and keep the username and code. The password is cleared after every sent attempt.
- Success replaces the form with `Your password is changed.`, the sign-in-again sentence and a single **Sign in** link; no typed value remains in state or the DOM.

## Verification

[`tests/AccountRecoveryForm.test.tsx`](../../tests/AccountRecoveryForm.test.tsx.md) and the Ticket 07 browser suites.
