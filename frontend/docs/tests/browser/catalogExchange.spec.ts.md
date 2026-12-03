# `tests/browser/catalogExchange.spec.ts`

Source: [`tests/browser/catalogExchange.spec.ts`](../../../tests/browser/catalogExchange.spec.ts)

Tickets 21 + 22 together: the export writes the import template, so a file the export just wrote imports again with nothing to change. Tags `@t21 @t22 @regression`; synthetic data in a fresh category per test.

| Acceptance IDs | Observable coverage |
| --- | --- |
| E2E-22-30, `@smoke` | An Admin filters the Products page by an F3 category, downloads the export through the dialog, previews that file on the Import page and sees 0 new, 0 updated, 0 problems, no problem rows and "3 unchanged". |
| E2E-22-31 | For an Admin and a Moderator, the CSV and XLSX export of a category (with a guarded `'`/`＝`/`＠` Bengali Product added) has the `HEADERS` header and previews and applies with all 4 rows unchanged; a later XLSX export shows the stored name, brand and version unchanged. |
| E2E-22-32 | A description `-for wounds` exported as CSV or XLSX is refused on preview as one `description` `FORMULA` problem (decision D9 kept). |

Helpers: [`catalogSupport.ts`](catalogSupport.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`catalogImportSupport.ts`](catalogImportSupport.ts.md). Backend counterpart: `CatalogExchangeRoundTripIT` ([backend page](../../../../backend/docs/src/test/java/bd/mediwish/catalog/CatalogExchangeRoundTripIT.java.md)).
