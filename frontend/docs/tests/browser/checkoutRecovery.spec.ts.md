# `tests/browser/checkoutRecovery.spec.ts`

Source: [`../../../tests/browser/checkoutRecovery.spec.ts`](../../../tests/browser/checkoutRecovery.spec.ts)

Ticket 25 T6 recovery:

- **E2E-25-08a** a guest's placement answer is lost: the form locks with **Try again** as the only action; after a reload the cart is kept, the form is empty, the placement record is stored and no storage write or stored value under any key holds a recipient value; a resubmission with another city conflicts and shows the already-placed Order without a password, and the cart empties.
- **E2E-25-08b** an account placement answer is lost: the locked **Try again** state shows; a reload shows the emptied account cart and sends nothing; refilled with the same lines, **Place order** replays the same Order (`200`) and keeps the re-seeded cart.
- **E2E-25-09** while the Delivery Fee cannot be read, `/cart` shows Delivery without the fee (the failure line's wording is not pinned), no Total and no **Checkout**, and `/checkout` shows a danger alert with **Try again** beside it; a double click sends one held request; a network error keeps the values, locks the form and writes no Order; **Try again** resends the same body once and places one Order.

The locked state means the four fields stay rendered with their values and natively `disabled`, **Place order** is absent or disabled, and **Try again** is enabled.

Tags: `@t25`, `@t25-T6`, `@t25-ui`, with `@recovery` and `@cross-24-25` (08a, 08b) or `@outage` (09). Written test-first on 2026-12-06: each test fails at its first positive control.
