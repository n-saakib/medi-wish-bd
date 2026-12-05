# `tests/catalogExportSupport.test.ts`

Source: [`tests/catalogExportSupport.test.ts`](../../tests/catalogExportSupport.test.ts)

Tickets 22 and 22.01 unit tests for the browser-test helpers in [`tests/browser/catalogExportSupport.ts`](browser/catalogExportSupport.ts.md). They prove the test tools before they judge the feature, and they passed before any export code existed (P-1 … P-4) and before the derived columns existed (P-5 … P-7).

| ID | Case |
| --- | --- |
| P-1 | `parseCsv` strips the BOM and reads quoted commas, doubled quotes, CRLF inside a cell, empty cells and Bengali text. |
| P-2 | `parseCsv` refuses a missing BOM, an unterminated quote and a record shorter than the header. |
| P-3 | `parseXlsx` reads a ZIP built in the test (stored and deflated entries): the sheet name, inline and shared strings, the cell types and the formula count. |
| P-4 | `expectedRow` guards exactly the trigger characters in the eight text columns for CSV, never the typed columns, and keeps raw values for XLSX; a Product without `effectivePrice` gets five empty derived cells (20 cells). |
| P-5 | `HEADERS` is `STORED_HEADERS` then `DERIVED_HEADERS`: 20 names, no duplicates. |
| P-6 | `expectedDerived`: unpriced → five empty cells; priced without a Discount → the price and four empty cells; a Product percentage and a Category flat Discount → the five strings; never `null` or `undefined` text. |
| P-7 | `expectedRow` never puts `'` before a derived cell, even one that starts with `-`, `=`, `+` or `@`, while text columns stay guarded; `cellOf` finds a cell by header and throws for a missing one. |

Runs in `npm run test:unit`; no API, browser or database is needed.
