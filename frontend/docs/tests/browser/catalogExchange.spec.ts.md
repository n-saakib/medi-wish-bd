# `tests/browser/catalogExchange.spec.ts`

Source: [`../../../tests/browser/catalogExchange.spec.ts`](../../../tests/browser/catalogExchange.spec.ts)

## Purpose

Catalog export and import in the real browser: the export dialog on `/staff/products`, the Import page `/staff/products/import`, and a file that goes out through one and back through the other.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-22-21, `@smoke` | both | Keyboard only: export the applied (not the typed) filter as Excel; request parameters, derived values match the list, focus returns to Export; one request; Escape sends none. |
| E2E-2201-23 | both | An untouched XLSX changes nothing; edited derived cells with a new description change only the description, no price or Discount. |
| E2E-21-16, `@smoke` | both | A Moderator downloads the template and imports a CSV; prices are not applied and the Moderator is told; list, editor and storefront agree. |
| E2E-21-18 | Chrome | Problem lines are listed, Import is disabled and nothing is written; the corrected file imports. |
| E2E-21-23 | Chrome | A double click sends one apply; a lost response is retried with the same import id and imports once. |
| E2E-21-25 | both | Keyboard at 375 and 1280 px: checking status, result and refusal focus, problem table headers with Import disabled and Remove (its lines are E2E-21-18), no page scroll, 44 px targets. |

## Data and limits

Synthetic Products in a fresh category per test. In E2E-21-23 the first apply is sent from the test with the page's token, origin, import id and file, because Chromium drops a blob-backed file part from an intercepted request body; its answer is then lost. Helpers: [`catalogSupport.ts`](catalogSupport.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`catalogExportDerivedSupport.ts`](catalogExportDerivedSupport.ts.md), [`catalogImportSupport.ts`](catalogImportSupport.ts.md), [`catalogImportFixtures.ts`](catalogImportFixtures.ts.md). File formats, formula guards and authorization are proved by backend tests.
