# `tests/StoreSettings.test.tsx`

Source: [source](<../../tests/StoreSettings.test.tsx>).

## Purpose

Ticket 32 mounted jsdom coverage of [`StoreSettings`](../src/admin/StoreSettings.tsx.md) through the real providers and a session client restoring an Admin: the page and card headings, the labelled checkbox described by its help text and **Save** disabled until changed (and again after changing back); two presses before the busy state renders send exactly one `{"enabled":true}`, the held save is disabled and `aria-busy`, then it announces "Setting saved." and disables Save; a refused save shows the mapped error and keeps the change; a refused read leaves only the focused Admin-only alert with no form and no server text; loading, a failed read with **Try again**, then the form. A Customer session is sent to `/account` without reading either setting.

## Ticket 38

The page units now mock both settings and expect two cards (cutoff first). New cutoff units (U-F2): the design title "Self-service cancellation cutoff" and help line (authenticated guests, **before** in bold), the Current chip, radio group (a `grid-3` fieldset) with the Default chip, Save enabled only for a different choice, one `PUT {cutoff}` for two presses before the busy state renders, the updated chip and history, a refused save and a lost answer shown in the card with the choice kept, the closed Change history (rows, Staff for a deleted Admin, No changes yet.), independent card failures, **Try again** on the cutoff card loading the saved cutoff, and the single Admin-only alert.
