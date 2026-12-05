# `tests/AccountRecoveryCard.test.tsx`

Source: [source](../../tests/AccountRecoveryCard.test.tsx).

## Purpose

Mounted units for [`AccountRecoveryCard`](../src/admin/AccountRecoveryCard.tsx.md): the eligible card (hint, one Start button, empty history), the pending-code chip and history rows (outcome, time, actor or `Deleted account`, method, `Code used`), `SELF`/`NOT_CUSTOMER` lines without a button or a pending chip, loading, load error with Retry (focus moves to the card heading), an invalid overview as a load error, `ACCESS_DENIED` rendering nothing, an in-place reload that keeps the focused Start button, a reload answering `NOT_CUSTOMER` moving focus to the heading, and no recovery request when the role detail is denied.
