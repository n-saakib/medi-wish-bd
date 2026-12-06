# `tests/browser/accountRecoveryA11y.spec.ts`

Source: [`../../../tests/browser/accountRecoveryA11y.spec.ts`](../../../tests/browser/accountRecoveryA11y.spec.ts)

Ticket 07 T7 accessibility and compatibility on the real browser and API. The project has no axe helper; the checks observe the controls and layout directly. Page objects (`checkDialog`, `recoverForm`, `recoveryCard`), `expectFieldError`, `expectDialogError`, `historyOutcomes`, `chipPattern`, `otherCode` and `newPassword` come from [`accountRecoverySupport.ts`](accountRecoverySupport.ts.md) and `tabTo` from `catalogSupport.ts`; only the focus-target, focus-trap and side-scroll checks are local.

- **E2E-07-31** (keyboard, names, focus, errors):
  - **Start recovery check** is reached with Tab, is at least 44×44 px and shows the amber ring (`accentColour`); Enter opens the dialog.
  - The dialog has the "How did you check?" and "Result" groups, the guidance text, an accessible name on every button and input, and 44 px option rows. Tab keeps focus in the modal (the browser's own UI may take it, never the page behind). Escape, and **Cancel** reached by Tab, close it and return focus to the button.
  - The radios move with the arrow keys; Enter in the password field submits. A wrong password is a field error per plan §4.8: `aria-invalid`, an `aria-describedby` message under the field with `role="alert"`, and the field cleared. A save failed at the network (`holdNext(…, fail)`) is a `role="alert"` dialog error linked to no field.
  - The issued view's **Done** returns focus to **Start recovery check**; the chip (any time) shows and the history shows the outcome as text.
  - `/recover-access` by keyboard alone: a malformed code is a client field error (`expectFieldError`: `aria-invalid` and a linked message, any text) with no request; a wrong code shows the code-invalid message under the code field, which is focused and empty; the right code completes, and the **Sign in** link opens `/sign-in`. Fields, the submit button and the link are 44 px targets with the amber ring.
- **E2E-07-32** (widths): at 375 px and 1280 px, the card, the dialog form, the issued view and `/recover-access` have no horizontal scroll; the dialog stays inside the viewport; the code shows whole on one line.

Tags: `@t07`, `@t07-T7`. Written test-first on 2026-12-06: fails on the missing Account recovery card. Not run yet.
