# `src/shell/FailedAttemptDialog.tsx`

Source: [`src/shell/FailedAttemptDialog.tsx`](../../../src/shell/FailedAttemptDialog.tsx)

## Purpose and behavior

The one failed-attempt note dialog (Ticket 41 section 8), shared by the delivery page ("Couldn't deliver", [`DeliveryOrderList`](../delivery/DeliveryOrderList.tsx.md)) and the staff **Record failed attempt** ([`DispatchSection`](../staffOrders/DispatchSection.tsx.md)).

- Props: `title`, optional `hint` (a visible paragraph), `send(note)` returning `'sent'` or `'refused'`, and `onClose(decided)`.
- A native modal `dialog.discount-dialog` with focus trap. One labelled textarea ("Short note for the team", `maxLength` 500), **Back** and a submit button. The form has `noValidate`.
- The note is checked with [`noteProblem`](../lib/noteText.ts.md) before sending. An invalid note shows an inline error with `role="alert"` ("Write a short note.", "Shorten the note to 500 characters or fewer." or "Remove tabs and other special characters from the note.") and sends nothing; the textarea's `aria-describedby` is the error id while an error shows, otherwise the hint id. The dialog itself is described by the hint (`aria-describedby`), so the hint is still announced while an error shows. The stripped note is sent.
- A refusal (`400`) keeps the dialog and the note open with "Check the note and try again.". The submit button is disabled while the request runs, so a double press sends one request; Escape and Back send nothing and call `onClose(false)`; an outcome calls `onClose(true)`.
- Copy lives under `outcome.note.*`.

## Verification

[`tests/DeliveryOrderList.test.tsx`](../../tests/DeliveryOrderList.test.tsx.md) and [`tests/DispatchSection.test.tsx`](../../tests/DispatchSection.test.tsx.md).
