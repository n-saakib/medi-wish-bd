# `tests/digitInputs.test.tsx`

Source: [`tests/digitInputs.test.tsx`](../../tests/digitInputs.test.tsx)

Ticket 65 U-F13, written test-first on 2026-12-20. Mounted checks that typed numeric fields show and send Latin digits when Bengali digits are typed, and that nothing else is altered:

- Registration mobile: eleven Bengali digits show and send `01712345678` with no field error; ten Bengali digits show Latin and are refused as short; an open IME composition keeps the typed value and ends Latin on `compositionend`, or on `blur` when no `compositionend` comes.
- Add-to-cart quantity, guest Tracking Number (`MW-7K3Q-৯২XD` becomes `MW-7K3Q-92XD`, sent Latin) and the cash-collection amount (`১০৪০.৫০` becomes `1040.50`).
- Registration mobile with a shown field error: blur and `compositionend` with an unchanged value keep the error and `aria-invalid` (code review round 1); a change clears it, and a Bengali value ended on blur turns Latin and clears it.
- **Table over the plan's field list** (`normalising`): registration mobile, add-to-cart quantity, guest Tracking Number, the staff guest-order checkout mobile and Tracking Number filters, the Order revision quantity and the cash-collection amount each run the same five cases: the Bengali typing shows what the Latin typing shows; an open composition is not touched and ends Latin on `compositionend`; blur ends it Latin when no `compositionend` comes; a Bengali digit typed in the middle of a filled field keeps the caret there; a composition opened mid-field keeps its text and caret, and ends Latin with the caret kept. A separate case submits the staff guest-order filters in both scripts and compares the request bodies.
- Never altered (regression guards that pass today): the registration password, username and email, the guest password, the header search text and the staff Product list search text `Napa ৫০০` (shown and sent as typed) and `profileFilter`'s admin-profile search text.

Not mounted here (E2E-65-08 covers them in the browser): checkout, address and profile mobiles, Product price, Discount value and refund amount.

Red until Ticket 65 T2 (the Bengali-to-Latin cases keep the Bengali digits today); the never-altered cases pass now.
