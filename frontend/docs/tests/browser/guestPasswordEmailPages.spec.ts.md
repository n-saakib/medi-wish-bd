# `tests/browser/guestPasswordEmailPages.spec.ts`

Source: [`../../../tests/browser/guestPasswordEmailPages.spec.ts`](../../../tests/browser/guestPasswordEmailPages.spec.ts)

Ticket 32 page specs (`@t32-T5`): **E2E-32-01** a guest presses **Email it to me** once and one email reaches the checkout address, with SMS and `/track` unchanged; **E2E-32-02** the optional checkout email field (label, type, hint, inline validation, stored on the Order only, hidden when the option is off or the options read fails, absent for accounts, placement conflict and replay); **E2E-32-04** Admin and Super Admin toggle the option on **Store settings**; **E2E-32-05** with the option off there is no field or button, a send is unavailable and Ticket 26 deliveries are unchanged.

E2E-32-02 empties the tab's guest cart (`sessionStorage` key `cartStorageKey`) after the steps that open checkout without placing, so the next step can add the Product from its card again (a card already in the cart shows its stepper, not **Add**).

Written test-first on 2026-12-09; contract, cases and commands: [ticket-32-e2e.md](../../ticket-32-e2e.md). No password, Tracking Number, mobile or email is written to a title or message.

Ticket 38 (written test-first on 2026-12-13): E2E-32-04 expects two settings cards, the cancellation cutoff card first and the guest-email card second, and checks only the guest-email card's text for password-SMS, cutoff, fee or history wording.
