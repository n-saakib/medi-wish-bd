# `tests/browser/catalogImportDemo.spec.ts`

Source: [`../../../tests/browser/catalogImportDemo.spec.ts`](../../../tests/browser/catalogImportDemo.spec.ts)

## Purpose

E2E-21-26, the recorded Ticket 21 demonstration (plan §1 demo script, E2E plan §3.4), tagged `@t21-demo` only. The file is skipped unless `MEDI_WISH_DEMO_DIR` is set, and the test runs in the `chrome` project only. Each step saves at least one full-page screenshot under `join(MEDI_WISH_DEMO_DIR, <project>)` and attaches it to the Playwright result; no video or trace. Synthetic data only, every name carries `token()`. `previewFile`, `expectTiles`, `onlyProduct` and `sessionTables` come from [`catalogImportSupport.ts`](catalogImportSupport.ts.md).

## Steps

1. The Admin creates Category "Demo Import …" and a Medicine through the Categories and product pages, prices it 100.00 / MRP 120.00 and activates it.
2. A Moderator follows Products → Import, downloads the template (its single line is the 15 headers) and chooses a CSV: two new Products, the existing Product renamed, and a price cell on one new row.
3. The preview shows New 2, Updated 1, Rows with problems 0, the notice "Price columns are ignored for Moderators. 1 row has a price or MRP that was not applied." and "Import 3 rows" (exact `importCopy` strings).
4. The Moderator imports; the success message has focus; Products lists both new Products as "Needs price" and the renamed Product at ৳100.00.
5. The Admin's XLSX prices one new Product at 45.50 / MRP 50.00 and activates it; its history reads Activated (Admin), Price set (Admin), Created (Moderator).
6. The Admin re-uploads the step-2 CSV and presses Import: "This file was already imported." in a focused alert. Re-uploading the step-5 XLSX shows "This file changes nothing." and "1 row has no changes." with Import disabled. Table fingerprints and import counts are unchanged.
7. An XLSX with an empty Sale unit and a formula cell lists two problems (rows 2 and 3), disables Import and shows the fix-the-file line; nothing is stored.
8. The active Product's public page shows its name, ৳45.50 and MRP ৳50.00.

Final state through the staff API: one imported Product `ACTIVE` at 45.50, the other `NEEDS_PRICE`, the first Product renamed at 100.00 / MRP 120.00, and `catalog_imports` has 2 more rows than at the start (the Moderator's CSV and the Admin's XLSX).

The price cell of step 2 sits on a new row, not on the update row: on the update row it would make the Admin's step-6 re-upload a `STALE` problem (it changes the price with an old version), which disables Import, so "already imported" could not be shown.

## Verification

Inside a plan §2.5 browser run:

```powershell
$env:MEDI_WISH_DEMO_DIR = '<ticket folder>\evidence\demo'
npm run test:browser -- --grep "@t21-demo" --project chrome
```

Without `MEDI_WISH_DEMO_DIR` the test is skipped; with it, before the feature exists, it fails at its first import step (the "Import" link is missing).
