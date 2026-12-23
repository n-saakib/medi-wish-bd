# `tests/digitInputs.test.tsx`

Source: [`tests/digitInputs.test.tsx`](../../tests/digitInputs.test.tsx)

Ticket 65 U-F13, written test-first on 2026-12-20. Mounted checks that typed numeric fields show and send Latin digits when Bengali digits are typed, and that nothing else is altered:

Every mounted field shows the Latin value after Bengali typing, is left alone during an open IME composition and ends it Latin on `compositionend`, or on `blur` when no `compositionend` comes:

- **Table** (`normalising`): the registration mobile, the Order revision quantity and the cash-collection amount (`১০৪০.৫০` becomes `1040.50`), one case per field that also compares with the Latin typing.
- **Field cases that also read what is sent**: the add-to-cart quantity, the guest Tracking Number (`MW-7K3Q-৯২XD` is sent as `MW-7K3Q-92XD`) and the staff guest-order checkout mobile and Tracking Number filters, whose request body is the same in both scripts.
- **Registration form**: a ten-digit Bengali mobile shows Latin and is refused as short; blur and `compositionend` with an unchanged value keep the error and `aria-invalid`; a change clears it, and a Bengali value ended on blur turns Latin and clears it. A submit shows no field error and sends the mobile Latin.
- **Caret** (registration mobile only; [digits](digits.test.ts.md) owns the rule): a Bengali digit typed or composed in the middle of a filled field keeps the caret there.
- **Never altered**: the registration password, username and email, the guest password, the header search text and the staff Product list search text `Napa ৫০০` (shown and sent as typed) and `profileFilter`'s admin-profile search text.

Not mounted here (E2E-65-08 covers them in the browser): checkout, address and profile mobiles, Product price, Discount value and refund amount.
