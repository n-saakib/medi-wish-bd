# `tests/refundSupport.test.ts`

Source: [source](../../tests/refundSupport.test.ts).

## Purpose

Unit checks of [`browser/refundSupport.ts`](browser/refundSupport.ts.md) for Tickets 35 and 36 ([`ticket-35-e2e.md`](../ticket-35-e2e.md)), with a mocked `execFileSync` and stubbed run schema and database variables:

- **Matchers:** a submit, a review and a record are told apart from each other, from other methods and paths, and from another origin.
- **`expectCustomerPayment`:** the accepted states, and one refusal per check of the helper; each row names the message of the check that must refuse it. An expectation mismatch names the field, never a value.
- **`expectStaffRefunds` with `expectPayment` and `afterRecord`:** the 5.2 figures, the approval floor, the recorded Refund rules (A5) and the expectation builders, in the same one-row-per-check form. An evidence mismatch never prints a reference, a note or an amount.
- **SQL readers:** the refund readers stay on one Order and return lengths, never text; the row counts; `moveCollectionBack` moves exactly one active collection.

## Running

From `frontend/`: `npx vitest run --project unit tests/refundSupport.test.ts`.
