# `tests/browser/deliveryOutcomeRegression.spec.ts`

Source: [`../../../tests/browser/deliveryOutcomeRegression.spec.ts`](../../../tests/browser/deliveryOutcomeRegression.spec.ts)

Ticket 41 T6 regression, security and recovery specs ([`ticket-41-e2e.md`](../../ticket-41-e2e.md)):

- **E2E-41-11** (`@regression`): (a) a second outcome from a stale page is `409` "This order was already updated." with one row written; (b) an Admin's Returned makes a Moderator's stale Arrange retry `409` with the stale alert and the latest detail; (c) an Order retried to another DeliveryPerson answers the old assignee's Delivered `404` "This order is no longer assigned to you." and writes nothing.
- **E2E-41-13** (`@recovery`): a held Delivered disables the control and a double press sends one request; a lost failed answer reloads the list ("already updated", no second POST); a lost retry answer reloads the detail with one retry row and "Your change went through."
- **E2E-41-14** (`@security @cross-08-41`): a demoted assignee is sent to sign-in and writes nothing; staff see the Out warning, record the failed attempt with a note, arrange the retry to D2 (History change line, one assignment row more, D2 sees the Retry chip); an eligible assignee's Order has no warning and no staff control.
- **E2E-41-15** (`@security`): the markup note, recipient values, Tracking Numbers and password stay out of URLs, titles, storage, console and the API log after the offset; customer and guest pages and the answers they read never hold the note; every delivery, staff, account and guest Order answer any page receives is `no-store`.

Tags: `@t41`, `@t41-T6`. Written test-first on 2026-12-10.
