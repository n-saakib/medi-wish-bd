# `src/admin/AccountRecoveryCard.tsx`

Source: [source](<../../../src/admin/AccountRecoveryCard.tsx>).

## Purpose

The **Account recovery** card on the Admin User detail page (plan §4.8), mounted by [`UserRolePage`](UserRolePage.tsx.md) inside the role form after the role detail loads, below Profile and Addresses.

## Observable behavior

- Loads the overview with [`loadRecoveryOverview`](../lib/accountRecovery.ts.md) while a staff session is held and not signing out; a sign-out hides the card at once and a late answer for a previous route id is ignored (the effect's cleanup; the keyed `UserRoleForm` also remounts the card per route).
- First load shows a `Loading recovery details…` status. `ACCESS_DENIED` renders nothing (the page already shows the denial); any other failure shows a danger alert with **Retry**, which moves focus to the card heading (`tabIndex={-1}`) while it reloads, as its own button unmounts.
- `ELIGIBLE` shows the hint, the `Code issued · expires {time}` warning chip while a live code exists, and the **Start recovery check** button; `SELF` and `NOT_CUSTOMER` show their reason line, no chip and no button; the history below still shows (or `No recovery checks yet.`).
- History is `No recovery checks yet.` or a **Previous checks** disclosure with a timeline: outcome text, time, the actor (or `Deleted account`) and method, and `Code used {time}` when completed.
- **Start recovery check** mounts a fresh [`AccountRecoveryDialog`](AccountRecoveryDialog.tsx.md). Cancel closes without a reload (also after a definite refusal such as `RECOVERY_REFUSED` or `ACCESS_DENIED`; the dialog's message explains it and a page reload refreshes the card); a recorded check reloads in place: the loaded card and its button stay until the new overview arrives, and focus returns to the button. If the new overview is no longer `ELIGIBLE` (for example the role changed meanwhile), the button goes and focus moves to the card heading.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/AccountRecoveryCard.test.tsx`](../../tests/AccountRecoveryCard.test.tsx.md), [`tests/AccountRecoveryDialog.test.tsx`](../../tests/AccountRecoveryDialog.test.tsx.md) and the Ticket 07 browser suites.
