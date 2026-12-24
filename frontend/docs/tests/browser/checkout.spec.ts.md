# `tests/browser/checkout.spec.ts`

Source: [`../../../tests/browser/checkout.spec.ts`](../../../tests/browser/checkout.spec.ts)

## Purpose

Guest and account COD checkout on `/checkout` against the built Next server, the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-25-01, 25-11, `@smoke` | both | Totals on `/cart` and `/checkout`, one `201` with the Tracking Number and password, the stored Order, the binding cookie and the account route refusal. |
| E2E-25-12 | both | Keyboard-only guest checkout at 320 and 1280 px with labels, a blank submit, focus on the confirmation and 44 px Copy buttons. |
| E2E-25-10 | both | The password is shown once, copied on request and never stored, logged or sent again; a second purchase replayed after a lost answer is a new Order without a password. |
| E2E-25-02, 25-07, 25-08b | both | Sign-in at checkout merges the cart; saved addresses; one placement id across a refused press, `/cart`, a lost answer, a reload and a replay. |
| E2E-25-08a | Chrome | After a lost answer and a reload, a changed resubmission shows the already-placed Order and empties the cart. |
| E2E-25-09 | Chrome | A failed fee read blocks checkout; a double click sends one request; Try again resends the same Order. |
| E2E-25-04b | Chrome | A reprice during checkout is refused; placing again uses the same id and the new price. |
| E2E-25-03, 25-06 | Chrome | An Order to a new address offers Save address; Bengali and HTML-looking text is stored as typed and shown as text. |

## Data and limits

- Each case creates its own Products, Customer and addresses. The guest e-mail option is pinned off (`pinGuestEmailOptionOff`).
- No Tracking Number, password, recipient or request body goes to a title or log; a lost answer is read only by the test.
- Field rules, the full address book and address limits are component and backend tests.
- The account-order case waits out one access token.
- Helpers: [`checkoutSupport.ts`](checkoutSupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md), [`addressSupport.ts`](addressSupport.ts.md).
