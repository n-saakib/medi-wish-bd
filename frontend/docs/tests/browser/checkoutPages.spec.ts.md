# `tests/browser/checkoutPages.spec.ts`

Source: [`../../../tests/browser/checkoutPages.spec.ts`](../../../tests/browser/checkoutPages.spec.ts)

Ticket 25 page journeys of COD checkout:

- **E2E-25-01** a guest places a COD Order from `/cart` → **Checkout**: one binding and one placement, the "Order placed" view with the Tracking Number and the one-time password, an empty cart, the stored Order, lines and outbox row, no secret in any table; a deliberate repeat is a second Order with a new placement id. Ticket 30 (2026-12-08): the guest Order placed view has no tracking link in `main` (plan 3.3).
- **E2E-25-02** a Customer places an Order to the preselected default address after an access-token refresh (every placement attempt, the refused `401` included, carries one id); the account cart empties. Saved-address radios are matched by address line, since their name is `{label} · {addressLine}` without the recipient name.
- **E2E-25-03** an Order to a typed address offers **Save address**; the save runs after the Order, and a full book refuses it without changing the Order.
- **E2E-25-04a/b** a Product deactivated, or repriced, while checkout is open is refused with the changed notice; the typed recipient fields stay (04b) and placing again keeps the placement id.
- **E2E-25-05** a closing account is refused, stays refused after a reload, and its `/cart` offers no **Checkout**.
- **E2E-25-06** blank and invalid recipient fields are linked errors that send nothing; Bengali and HTML-looking text is stored as typed.
- **E2E-25-07** a guest signs in from checkout and the merged account cart checks out to the default address.
- **E2E-25-13** a Moderator sees the same **Checkout** link and form and places an Order on its own account.

Tags: `@t25`, `@t25-T5` or `@t25-T6`, `@t25-ui`, plus `@security` and `@cross-NN-25` tags per test. Written test-first on 2026-12-06: each test fails at its first positive control, `/cart` has no **Checkout** link or `/checkout` does not exist.

## Ticket 65

E2E-25-06 is inverted for Bengali digits (test-first, 2026-12-20; red until T2): ten Bengali digits typed in the mobile show `0171234567` and are refused as invalid; eleven show `01712345678` with no field error, and the Order placed with Bengali text stores and sends `01712345678`.
