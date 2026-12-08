# `src/staffOrders/GuestPasswordSection.tsx`

Source: [`src/staffOrders/GuestPasswordSection.tsx`](../../../src/staffOrders/GuestPasswordSection.tsx)

## Purpose and behavior

`GuestPasswordSection({ orderId, trackingNumber, credentialVersion, onClosed })` is the **Guest password** card of a guest Order's staff detail (Ticket 45), rendered by [`StaffOrderDetail`](StaffOrderDetail.tsx.md) only when the detail has `guestAccess`. It shows the heading, a reminder that a matching mobile alone is not verification, and **Regenerate password**, which opens a native modal dialog. Focus returns to the button when the dialog closes.

The dialog ("Regenerate password · {Tracking Number}") asks how the caller was verified (one or more of four method checkboxes), a **Reason and notes** textarea (up to 500 characters; the hint says not to write the password, ID numbers or payment details) and the outcome (**Verified** or **Not verified · record only**). **Record verification** is the primary action.

- **Validation.** An empty methods list, a blank note or no outcome shows an inline error linked by `aria-describedby`, focuses the first invalid field and sends nothing. Editing a field clears its error.
- **Command.** One `regenerateGuestPassword` call with `{commandId, credentialVersion, methods (in a fixed order), outcome, note (trimmed)}`. The command id is generated once per dialog opening (`crypto.randomUUID()`), so every retry in that opening resends the same command.
- **In flight.** A ref lock ignores a second submit, Cancel, Escape and a browser-initiated close until the answer arrives, so a late answer is never dropped; the fields and buttons are disabled.
- **Results.** A fresh verified answer shows **New password**, the password in `<code translate="no">`, the shown-once note (live region) and **Copy** (a polite "Copied" status). A not-verified answer shows "Verification recorded. The password wasn't changed." A replay shows that the password was regenerated but cannot be shown again. Focus moves to the result heading, so a stray Enter or Space does not hit **Done**. The password lives only in the dialog's state: never in a URL, storage, title or the reloaded detail.
- **Failures.** `409` closes the dialog as `stale`. `404` closes it as `reload`. An uncertain failure (no answer, an invalid answer or a `5xx`) keeps the dialog with "We couldn't confirm the result. Try again." and the same command id, so the retry replays instead of regenerating twice; the fields stay disabled until a later answer, so the retry resends the same body (a changed body would be refused as `ID_CONFLICT`). Any other refusal shows its bounded message and keeps the dialog.
- **Closing.** `onClosed('none')` when no command was sent, `'reload'` once one may have reached the server, `'stale'` after a `409`. The detail reloads only after the dialog has closed, so the reload cannot unmount a shown password.

## Design reasoning

Regeneration is irreversible and secret-bearing, so the dialog has one primary action, shows the secret once, and prefers a safe retry (same id) over a second regeneration.

## Verification

[`tests/GuestPasswordSection.test.tsx`](../../tests/GuestPasswordSection.test.tsx.md); browser specs `guestPassword*.spec.ts` ([ticket-45-e2e.md](../../ticket-45-e2e.md)).
