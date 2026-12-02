# `tests/catalogExportSupport.test.ts`

Source: [`tests/catalogExportSupport.test.ts`](../../tests/catalogExportSupport.test.ts)

Ticket 22 unit tests for the browser-test helpers in [`tests/browser/catalogExportSupport.ts`](browser/catalogExportSupport.ts.md). They prove the test tools before they judge the feature, and they passed before any export code existed.

| ID | Case |
| --- | --- |
| P-1 | `parseCsv` strips the BOM and reads quoted commas, doubled quotes, CRLF inside a cell, empty cells and Bengali text. |
| P-2 | `parseCsv` refuses a missing BOM, an unterminated quote and a record shorter than the header. |
| P-3 | `parseXlsx` reads a ZIP built in the test (stored and deflated entries): the sheet name, inline and shared strings, the cell types and the formula count. |
| P-4 | `expectedRow` guards exactly the trigger characters in the eight text columns for CSV, never the typed columns, and keeps raw values for XLSX. |

Runs in `npm run test:unit`; no API, browser or database is needed.
