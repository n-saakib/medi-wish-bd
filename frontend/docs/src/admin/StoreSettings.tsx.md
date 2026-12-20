# `src/admin/StoreSettings.tsx`

Source: [source](<../../../src/admin/StoreSettings.tsx>).

## Purpose

The Ticket 32 Store settings page body (plan D13; design `agent-docs/ui-design/admin-settings.html`, the **Guest order password email** card only). An Admin turns on or off the option that lets a guest email their just-displayed password once from the Order placed view.

## Behavior

- Uses `useSessionRedirect('staff')` and renders only in a staff session. It reads [`loadGuestPasswordEmailSetting`](../lib/storeSettings.ts.md) once, showing "Loading settings…" (`role="status"`) meanwhile.
- One `section.card`: the h2 **Guest order password email**, a checkbox labelled "Offer “Email it to yourself” on the order confirmation page" with its help text linked by `aria-describedby`, and **Save** (the only, primary action) in the card foot. Save is disabled until the box differs from the saved value and while saving (`aria-busy`); a second press does nothing.
- A save writes `saveGuestPasswordEmailSetting(enabled)`; success shows "Setting saved." (success `status` alert) and disables Save again; a refusal shows its mapped `errors` copy as a danger alert and keeps the change. Changing the box again clears either alert. Alerts appear only when they occur.
- A refused read (`ACCESS_DENIED`, a Moderator) leaves only the focused danger alert "Only Admins can change store settings." and no form; another read failure shows "We couldn't load the settings. Try again." with **Try again**, which reads again.

## Design deviations

Only the guest-email card is built: the cancellation cutoff, Delivery fee and Change history cards belong to Tickets 38 and 60 (no history is kept, plan Q5), so the design's lead line about recorded changes is left out.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/StoreSettings.test.tsx`](../../tests/StoreSettings.test.tsx.md); browser specs `guestPasswordEmailPages.spec.ts` (E2E-32-04), `guestPasswordEmailA11y.spec.ts` and `guestPasswordEmailDemo.spec.ts`.

## Ticket 38

The page now has two independent cards, each with its own read, failure and **Try again**: the **Self-service cancellation cutoff** card first (the saved cutoff as a `Current: {label}` chip, the design's help line that Customers and authenticated guests can cancel online **before** the Order reaches the chosen status, a `grid-3` fieldset of three radios (as `admin-settings.html`) with the Default chip on Ready for delivery and a hint each, the line that cancellation after dispatch goes through support, **Save cutoff** enabled only while the choice differs from the saved value) then the guest email card. A closed `<details>` **Change history** (not a card) lists the newest 20 changes in a table (When, Old, New, Admin; a deleted Admin shows `staffOrders.formerStaff`) or "No changes yet.". A refused read of either setting leaves only the Admin-only alert. Verified in [`tests/StoreSettings.test.tsx`](../../tests/StoreSettings.test.tsx.md).
