# `CatalogExchangeRoundTripIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogExchangeRoundTripIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogExchangeRoundTripIT.java)

## Purpose

Tickets 21 + 22 exchange round-trip tests (tags `integration`, `contract`, `regression`; the first also `sanity`) on the real API and a run-owned PostgreSQL schema, started through `CatalogImportTestApi`. They prove that the export writes the import template, so a just-exported file needs no editing to import again.

| Method | Proves |
| --- | --- |
| `anExportedCsvOrXlsxReimportsWithEveryRowUnchangedForAdminAndModerator` | Three priced Products plus one whose category, name, brand and description start with `'`, `＝` or `＠` (so CSV guards them) and hold Bengali text and a line break. For an Admin and a Moderator, the CSV and XLSX export each preview and apply with every row UNCHANGED (no creates, updates or problems). Afterwards every Product keeps its version, name, brand and description. |
| `anExportedValueThatStartsLikeAFormulaIsStillRefusedOnImport` | A description `-for wounds` exports (CSV guarded, XLSX raw) and previews in both formats as one problem row `description` `FORMULA`: removing the CSV guard does not bypass decision D9. |

Reuses `CatalogExportIT` (`EXPORT`, `id`, `threeProducts`), `CatalogImportTestApi.report` and `StaffCatalogImportIT` (`expected`, `problem`).
