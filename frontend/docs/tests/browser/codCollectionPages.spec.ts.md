# `tests/browser/codCollectionPages.spec.ts`

Source: [`../../../tests/browser/codCollectionPages.spec.ts`](../../../tests/browser/codCollectionPages.spec.ts)

Ticket 42 E2E-42-01 to 06 ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T5` and the cross tags of the cases.

- **E2E-42-01** (`@regression`). K orders, D1 delivers in the browser (no row, no money moved), M finds the Order under Cash to record, records the prefilled amount, the Payment and entry line read as planned, it persists after a reload, K sees the Paid line and no money keys, fingerprints unchanged.
- **E2E-42-02.** An Admin records a 16.00 shortfall at the pickup minute and a 4.00 excess on retried guest Orders; hints, the required note label, the Less and More rows, and G's entry line with the pickup minute persist after reloading both; guest tracking shows none of it.
- **E2E-42-03** (`@regression`). Out, Returned and Delivered Orders read not collected; only Delivered offers the action and is under Cash to record; a record on Returned is `409`.
- **E2E-42-04.** Empty, zero, early, future and unexplained entries show inline alerts (the note labelled "Note (required)" during its error), send nothing and keep the dialog open; the API refuses a three-decimal amount and a shortfall without a note; after a reload the chip still reads not collected and **Record cash collected** is offered; positive control: a whitespace note at the total is sent as `null`.
- **E2E-42-05** (`@security`), two tests. *Browser guard* (green before the feature): Confirm delivery has no cash field and sends only `{version}`; D1 is sent to `/account` from the staff detail. *API* (red until T4, when a `403` can no longer come from CSRF): D1 is `403` on record and void of the Order D1 delivered, with no row; positive control: M records it.
- **E2E-42-06.** Void and record again: ten times the total, voided with a reason, re-recorded; both entries stay, only the active amount counts, and P leaves Cash to record (API) after the re-record and after a reload.

Row and total comparisons go through `expectSame` (booleans), so a failure prints no amount, note or reason.

Written test-first on 2026-12-10; not yet run against a server.

## Ticket 35

The customer and guest steps now expect the Paid (cash on delivery) line (the Customer reads `paid`), still with no collection or excess figures.

The ten-times void, the re-record at the total and its reload pass an explicit `refund` expectation: the withdrawn excess entry decided by A (D14, A7).
