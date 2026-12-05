# `src/admin/AccountRecoveryCard.tsx`

Source: [source](<../../../src/admin/AccountRecoveryCard.tsx>).

## Purpose

The **Account recovery** card on the Admin User detail page (plan §4.8), mounted by [`UserRolePage`](UserRolePage.tsx.md) inside the role form after the role detail loads, below Profile and Addresses.

## Observable behavior

- Loads the overview with [`loadRecoveryOverview`](../lib/accountRecovery.ts.md) while a staff session is held and not signing out; a sign-out hides the card at once and a late answer for a previous route id is ignored.
- First load shows a `Loading recovery details…` status. `ACCESS_DENIED` renders nothing (the page already shows the denial); any other failure shows a danger alert with **Retry**.
- `ELIGIBLE` shows the hint, the `Code issued · expires {time}` warning chip while a live code exists, and the **Start recovery check** button; `SELF` and `NOT_CUSTOMER` show their reason line, no chip and no button.
- History is `No recovery checks yet.` or a **Previous checks** disclosure with a timeline: outcome text, time, the actor (or `Deleted account`) and method, and `Code used {time}` when completed.
- **Start recovery check** mounts a fresh [`AccountRecoveryDialog`](AccountRecoveryDialog.tsx.md). Cancel closes without a reload; a recorded check reloads in place: the loaded card and its button stay until the new overview arrives, and focus returns to the button.

## Verification

[`tests/AccountRecoveryCard.test.tsx`](../../tests/AccountRecoveryCard.test.tsx.md), [`tests/AccountRecoveryDialog.test.tsx`](../../tests/AccountRecoveryDialog.test.tsx.md) and the Ticket 07 browser suites.
