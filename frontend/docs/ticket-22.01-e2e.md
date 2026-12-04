# Ticket 22.01 E2E development contract

Derived effective price and applied Discount columns in the catalog export, branch `ticket-22.01-export-derived-prices` based on `70521c5`. The browser tests were written first and failed on their positive controls; the backend and frontend implementation followed on this branch.

## Accepted behavior

The CSV and XLSX export (Ticket 22) gains five columns after the 15 stored ones: `derived.effectivePrice`, `derived.discountTargetType`, `derived.discountKind`, `derived.discountValue` and `derived.discountSaving`. Their values are what the staff Product list shows for the same Asia/Dhaka business date (greatest saving wins; empty when there is no price or no applied Discount; never formula-guarded). The export dialog hint becomes "Exports catalog fields and today's derived prices; no customer or order data." The import (Ticket 21) ignores exactly those five headers: they never change a price or a Discount and never cause a problem; the report gains `derivedCellsIgnored`, and the Import page shows "Derived price columns are for reference only. {n} row(s) has/have derived values that differ from today's prices; they were not imported." only when that count is above zero. Authorization and refusals of the export are unchanged.

## Coverage table

| Contract | Executable targets |
| --- | --- |
| Header, order, string cells, empty values | E2E-2201-01, 02, 04 (`@t2201-T2`); P-5, P-6 |
| Values equal the staff list; Discount selection, rounding, business date, changes | E2E-2201-03, 05–08, 10 (`@t2201-T5`) |
| Exact decimals; derived cells not guarded, text still guarded | E2E-2201-09; P-7 |
| Authorization unchanged; Moderator sees what it already sees | E2E-2201-11, 12 (`@t2201-T6`) |
| Re-import unchanged; edited, new-row, formula, hidden and near-miss derived cells | E2E-2201-13–19 |
| Staff pages: dialog hint, downloads, import note | E2E-2201-20–25 (20 is `@t2201-T7 @smoke`, 22 is `@t2201-T3`); U-F1 (report projection) and U-F2 (Import page note) |
| Ticket 22 regression | E2E-22-17 renamed to "a Discount changes the derived columns, not the stored price"; every Ticket 22 export test now demands the 20-column header through the shared `HEADERS`/`expectedRow`; E2E-22-25 and 22-27, which compared no header, now assert it too |
| Ticket 21 regression | `reportKeys` includes `derivedCellsIgnored`, so every exact report check of Tickets 21/22 requires the new key |

## Files

[`catalogExportDerivedApi.spec.ts`](tests/browser/catalogExportDerivedApi.spec.ts.md) (E2E-2201-01–19), [`catalogExportDerivedUi.spec.ts`](tests/browser/catalogExportDerivedUi.spec.ts.md) (E2E-2201-20–25), helpers [`catalogExportDerivedSupport.ts`](tests/browser/catalogExportDerivedSupport.ts.md) (fixture F4, snapshots, tamper and rebuild), changed helpers [`catalogExportSupport.ts`](tests/browser/catalogExportSupport.ts.md) and [`catalogImportSupport.ts`](tests/browser/catalogImportSupport.ts.md), and the helper units [`catalogExportSupport.test.ts`](tests/catalogExportSupport.test.ts.md) (P-1–P-7). Tags: `@t2201` plus `@t2201-T2` … `@t2201-T7`; cross-ticket cases also carry `@cross-08-2201`, `@cross-14-2201`, `@cross-16-2201` or `@cross-21-2201`.

Frontend implementation: [`messages/en.json`](messages/en.json.md) (new hint, `catalogImport.derivedNotice`), [`src/lib/catalogImport.ts`](src/lib/catalogImport.ts.md) (`derivedCellsIgnored`) and [`src/catalog/CatalogImport.tsx`](src/catalog/CatalogImport.tsx.md) (the muted note in the preview and with the result), with the units [`catalogImport.test.ts`](tests/catalogImport.test.ts.md) (U-F1), [`CatalogImport.test.tsx`](tests/CatalogImport.test.tsx.md) (U-F2) and the hint in [`catalogPages.test.ts`](tests/catalogPages.test.ts.md#ticket-22).

Test-side choices: the import cases export first, so before the feature their failure is the 20-column header rather than the import; `discountSnapshot` leaves out `productCount`, which counts the Category's Products and changes when a test creates one; E2E-2201-10 pins each filter's expected Products, because the export and the list share one query; E2E-2201-14/15 change Discount DP to 15.00 flat before the replay, so only a stored report gives the count 2; E2E-2201-15 writes the XLSX derived money cells as numbers, as Excel does; E2E-2201-25 puts the selling-price edit on a different row from the derived edit, so a backend that counted the Moderator's price edit would show 2.

## Development gates

From the worktree's `frontend`, with tools activated, the 55433 test cluster, and ports `18115`/`3115` free (check first; never stop another session's process):

```powershell
npm run lint; npm run typecheck
npm run test:unit -- catalogExportSupport
npm run test:browser -- --grep "@t2201"
npm run test:browser -- --grep "@t21|@t22"
```

`--grep "@t22"` also matches `@t2201`.

## Remaining obligations

The red run is recorded in the ticket's tracker evidence; record the green run of the gates above (with `npm run verify` and the cumulative `@t21|@t22` suites) there as well.
