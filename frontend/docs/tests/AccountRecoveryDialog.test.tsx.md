# `tests/AccountRecoveryDialog.test.tsx`

Source: [source](../../tests/AccountRecoveryDialog.test.tsx).

## Purpose

Mounted units for [`AccountRecoveryDialog`](../src/admin/AccountRecoveryDialog.tsx.md) through the card: labels and legends, submit gating, one `commandId` per opening (reused on retry, new on reopen), the wrong-password field error, one dialog-level alert per other failure (including invalid response and network failure), Tab and Shift+Tab wrapping between the checked radio and Save check and from the last radio of an unchecked first group, Cancel/Escape without reload and focus return, the busy state (Cancel disabled, Escape ignored, one POST), the issued view (code alone in `.secret-value`, no live region, its heading focused rather than Done, Tab from the heading left to the browser and Shift+Tab from it or Tab from Done landing on Done, Done or Escape removes the code and reloads), the not-verified and replay results (Done focused and described by the result text; a replayed not-verified check shows the not-verified text), Cancel after a lost, `5xx` or invalid answer reloading the card (not after a definite `429`), and a browser-forced close (only `close`, no `cancel`): re-opened while saving so the code still shows, and closing the form view without a reload or the issued view exactly as Done.
