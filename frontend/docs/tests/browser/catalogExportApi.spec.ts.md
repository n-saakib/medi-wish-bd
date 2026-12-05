# `tests/browser/catalogExportApi.spec.ts`

Source: [`tests/browser/catalogExportApi.spec.ts`](../../../tests/browser/catalogExportApi.spec.ts)

Ticket 22 catalog export through the real API (browser test plan §4.1). Cells are looked up by the template column names of `HEADERS` (for example `saleUnit`, `brandName`, `sellingPrice`, `version`). Each test creates its own uniquely named category and filters by it, uses synthetic data only, and starts with a positive control that holds only once the export route exists (before it, `GET /api/staff/products/{id}` answered with `400`).

| Acceptance IDs | Observable coverage |
| --- | --- |
| E2E-22-01/02, `@t22-T4` | CSV and XLSX hold every supported field of every matching Product, in name order; XLSX has one `Products` sheet of string cells. |
| E2E-22-03/04, `@t22-T5` | Each list filter (literal `100%_` search, each status, review, a combination) exports the same ids as the list over all pages; CSV and XLSX agree cell by cell. |
| E2E-22-05–07, `@t22-T5` | CSV quoting and the formula guard; XLSX keeps formula-leading text raw with no formula; decimals, text identifiers and Bengali text survive. |
| E2E-22-08–10, `@t22-T5` | A no-match filter gives a header-only file; name, type, encoding, cache and exposed `Content-Disposition`; bad input gets the bounded `400`, never a file. |
| E2E-22-11–15, `@t22-T6`, `@security` | Only Admin and Moderator export (`401`/`403` otherwise, smoke); Moderator gets the Admin file and still cannot change prices; role change and revoked session stop an issued token; other methods never return a file. |
| E2E-22-16–18, `@regression` | The whole-catalog file holds catalog data only; a Discount changes the derived columns (`derived.effectivePrice` and the full `expectedRow`), not the stored `sellingPrice`; list and detail routes are unchanged. |
| E2E-22-19, `@t22-T7` | 55 Products export in full, beyond one list page. |

Since Ticket 22.01 the shared helpers demand the 20-column header and rows (`HEADERS`, `expectedRow`, `expectExportWorks`), so these tests also check the derived columns; E2E-22-17 was renamed from “a Discount changes nothing in the file” ([ticket-22.01-e2e.md](../../ticket-22.01-e2e.md)).

Helpers: [`catalogExportSupport.ts`](catalogExportSupport.ts.md). Commands and status: [ticket-22-e2e.md](../../ticket-22-e2e.md).
