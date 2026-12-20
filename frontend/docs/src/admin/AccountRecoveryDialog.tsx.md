# `src/admin/AccountRecoveryDialog.tsx`

Source: [source](<../../../src/admin/AccountRecoveryDialog.tsx>).

## Purpose

The modal **Recovery check** dialog (plan §4.8). One opening is one command: a `commandId` from `crypto.randomUUID()` is reused by every retry in that opening, so a lost answer is replayed by the API instead of issuing a second code.

## Observable behavior

- A native `<dialog>` opened with `showModal()`, labelled by its heading, with Tab trapped inside by the shared [`trapFocus`](../shell/trapFocus.ts.md). Closing returns focus to the card's **Start recovery check** button.
- The form shows the guidance, a **How did you check?** radio group, a **Result** radio group (no default choice) and **Your password** (`autocomplete="current-password"`). **Save check** is enabled only once all three are set; a whitespace-only password counts as unset (as `ProfileForm`'s current password), since the API refuses it as `INVALID_REQUEST`.
- While saving, the groups, the password, **Cancel** and Escape are disabled; a browser-forced close re-opens the modal until the answer arrives. The password is cleared after every attempt.
- `CURRENT_PASSWORD_INVALID` is a field error under the password (`aria-invalid`, `aria-describedby`, `role="alert"`) and focuses it. `TOO_MANY_ATTEMPTS`, `RECOVERY_REFUSED`, `ID_CONFLICT`, `ACCESS_DENIED` and every other failure (including an invalid response or a network error) are one dialog-level danger alert. After a failure whose outcome is unknown (no `ApiError`, status `0` or `5xx`, or `INVALID_RESPONSE`), as in `AddressDialog`, Cancel or Escape still reloads the card, since the server may have recorded the check.
- An issued code shows the username, the code alone in a `.secret-value` block and its expiry, with no live region. A not-verified check, including a replayed one, shows `Check saved. No code was issued.`; a replayed confirmed check shows the replay sentence. The issued view focuses its `Read this to the customer` heading (`tabIndex={-1}`), so a stray Enter or Space after saving cannot hit **Done** and discard the code unseen; **Done** is the next Tab stop. The not-verified and replay views focus **Done**, whose `aria-describedby` points at the result text so a screen reader reads it with the button. Done or Escape closes and reloads the card, unmounting the code.

## Boundaries

The code lives only in this component's state; it is never stored, logged, put in the URL or copied.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/AccountRecoveryDialog.test.tsx`](../../tests/AccountRecoveryDialog.test.tsx.md) and the Ticket 07 browser suites.
