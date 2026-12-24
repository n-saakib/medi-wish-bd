# `tests/AccountRecoveryCard.test.tsx`

Source: [source](../../tests/AccountRecoveryCard.test.tsx).

## Purpose

Mounted units for [`AccountRecoveryCard`](../src/admin/AccountRecoveryCard.tsx.md): the pending-code chip and history rows (outcome, time, actor or `Deleted account`, method, `Code used`), the `SELF` line without a button or a pending chip, loading, a load error with Retry that shows the eligible card (hint, one Start button, empty history; focus moves to the card heading), `ACCESS_DENIED` rendering nothing, an in-place reload that keeps the focused Start button, a reload answering `NOT_CUSTOMER` moving focus to the heading, and no recovery request when the role detail is denied.
