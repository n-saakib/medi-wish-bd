# Ticket 22.01 E2E development contract

Derived effective price and applied Discount columns in the catalog export, branch `ticket-22.01-export-derived-prices` based on `70521c5`. The browser tests were written first and failed on their positive controls; the backend and frontend implementation followed on this branch.

## Accepted behavior

The CSV and XLSX export (Ticket 22) gains five columns after the 15 stored ones: `derived.effectivePrice`, `derived.discountTargetType`, `derived.discountKind`, `derived.discountValue` and `derived.discountSaving`. Their values are what the staff Product list shows for the same Asia/Dhaka business date (greatest saving wins; empty when there is no price or no applied Discount; never formula-guarded). The export dialog hint becomes "Exports catalog fields and today's derived prices; no customer or order data." The import (Ticket 21) ignores exactly those five headers: they never change a price or a Discount and never cause a problem; the report gains `derivedCellsIgnored`, and the Import page shows "Derived price columns are for reference only. {n} row(s) has/have derived values that differ from today's prices; they were not imported." only when that count is above zero. Authorization and refusals of the export are unchanged.

## Coverage table

Ticket 71 merged the export browser specs. The cases that remain are below; the other E2E-2201 cases (header, values, decimals, authorization and the page note) are backend and component tests.

| Case | Spec | Tags | Projects |
| --- | --- | --- | --- |
| E2E-2201-23: an exported file imports unchanged; edited derived cells change no price or Discount | [`catalogExchange.spec.ts`](tests/browser/catalogExchange.spec.ts.md) | `@t21`, `@t22` | both |
| E2E-22-21: keyboard export as Excel with derived prices | `catalogExchange.spec.ts` | `@t22`, `@smoke` | both |
| E2E-21-16: a Moderator's import applies no price | `catalogExchange.spec.ts` | `@t21`, `@smoke` | both |
| E2E-14-42: the export dialog at phone and desktop widths | [`catalogAdmin.spec.ts`](tests/browser/catalogAdmin.spec.ts.md) | `@t14`, `@t22` | both |

## Files

The helpers are [`catalogExportDerivedSupport.ts`](tests/browser/catalogExportDerivedSupport.ts.md) (fixture F4, snapshots, tamper and rebuild), [`catalogExportSupport.ts`](tests/browser/catalogExportSupport.ts.md) and [`catalogImportSupport.ts`](tests/browser/catalogImportSupport.ts.md), with their units in [`catalogHelpers.test.ts`](tests/catalogHelpers.test.ts.md).

Frontend implementation: [`messages/en.json`](messages/en.json.md) (new hint, `catalogImport.derivedNotice`), [`src/lib/catalogImport.ts`](src/lib/catalogImport.ts.md) (`derivedCellsIgnored`) and [`src/catalog/CatalogImport.tsx`](src/catalog/CatalogImport.tsx.md) (the muted note in the preview and with the result), with the units [`catalogImport.test.ts`](tests/catalogImport.test.ts.md) (U-F1), [`CatalogImport.test.tsx`](tests/CatalogImport.test.tsx.md) (U-F2) and the hint in [`catalogPages.test.ts`](tests/catalogPages.test.ts.md#ticket-22).

Test-side choice: `discountSnapshot` leaves out `productCount`, which counts the Category's Products and changes when a test creates one.

## Development gates

From the worktree's `frontend`, with tools activated, the 55433 test cluster, and ports `18115`/`3115` free (check first; never stop another session's process):

```powershell
npm run lint; npm run typecheck
npm run test:unit -- catalogHelpers
npm run test:browser -- --grep "@t21|@t22"
```

## Remaining obligations

The red run is recorded in the ticket's tracker evidence; record the green run of the gates above (with `npm run verify` and the cumulative `@t21|@t22` suites) there as well.
