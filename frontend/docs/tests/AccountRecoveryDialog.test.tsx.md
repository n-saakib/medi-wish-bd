# `tests/AccountRecoveryDialog.test.tsx`

Source: [source](../../tests/AccountRecoveryDialog.test.tsx).

## Purpose

Mounted units for [`AccountRecoveryDialog`](../src/admin/AccountRecoveryDialog.tsx.md) through the card: labels and legends, submit gating, one `commandId` per opening (reused on retry, new on reopen), the wrong-password field error, one dialog-level alert per other failure (including invalid response and network failure), Cancel/Escape without reload and focus return, the busy state (Cancel disabled, Escape ignored, one POST), the issued view (code alone in `.secret-value`, no live region, Done focused, Done or Escape removes the code and reloads) and the not-verified and replay results.
