# `deliveryHelpers.test.ts`

Source: [`../../tests/deliveryHelpers.test.ts`](../../tests/deliveryHelpers.test.ts)

Unit checks of the delivery browser helpers whose failure would let a defect or a leak pass, with no running application or PostgreSQL (one file-wide `node:child_process` mock; some cases that build SQL need `TEST_DB_HOST` and `TEST_DB_PORT` set). One top-level `describe` per helper:

- [`dispatchSupport.ts`](browser/dispatchSupport.ts.md): the cash pattern; the delivery item (current lines, payable, `previousAttempt`, the cancellation flag), page, people and query checks; the request matchers.
- [`deliveryOutcomeSupport.ts`](browser/deliveryOutcomeSupport.ts.md): the keys forbidden in a customer answer (and that a non-JSON answer throws instead of passing); the outcome item check; the catalog fingerprint SQL, which refuses a table name that could change it; the outcome command matchers.
- [`codCollectionSupport.ts`](browser/codCollectionSupport.ts.md): the record request body; the active-collection count; the record and void matchers.
- [`manualReviewSupport.ts`](browser/manualReviewSupport.ts.md): the review block, rejected Order and review-leak checks; the accepted snapshot and money fingerprint; the review matchers.

Run with `npx vitest run --project unit tests/deliveryHelpers.test.ts`.
