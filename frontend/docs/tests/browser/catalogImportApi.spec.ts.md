# `tests/browser/catalogImportApi.spec.ts`

Source: [`../../../tests/browser/catalogImportApi.spec.ts`](../../../tests/browser/catalogImportApi.spec.ts)

## Purpose

Ticket 21's import routes (`POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports`, plan §4.0.3) exercised through real HTTP with multipart bodies, the [`catalogSupport.ts`](catalogSupport.ts.md) actors, the file builders of [`catalogImportFixtures.ts`](catalogImportFixtures.ts.md) and the helpers of [`catalogImportSupport.ts`](catalogImportSupport.ts.md). Each test creates its own synthetic Category and Products (names carry `token()`; no real brand, generic or manufacturer names), builds update rows from a fresh `getProduct` + `exportRow` unless it tests staleness, and asserts state: Products through `getProduct`/`listProducts`, history entries and their `actorUsername`, and row counts through `importCounts()`, `catalogImportRow` and `psql`. "Nothing changed" means `tableFingerprints(['user_sessions', 'user_session_refresh_tokens'])` and `importCounts()` are both equal before and after.

Tags: `@t21` with `@t21-T4`, except E2E-21-12 (`@t21-T6`, `@regression`) and E2E-21-24 (`@t21-T6`, `@cross-08-21`).

## Tests

- **E2E-21-01** — no token gets `401 AUTHENTICATION_REQUIRED` and a Customer `403 ACCESS_DENIED` on both routes, changing nothing; a Moderator and an Admin each preview and apply their own two-row file, and the new Products are inactive, `NEEDS_PRICE`, with one `CREATED` entry by that actor.
- **E2E-21-02** — as Admin, a missing, repeated or extra part, a missing or malformed `id`, and an `id` in the query string each get `400 INVALID_REQUEST`; a JSON body gets `415 INVALID_REQUEST`; error bodies hold exactly `code`, `message`, `requestId`; nothing changed.
- **E2E-21-03** — a CSV with a BOM, shuffled mixed-case headers and a quoted description holding a comma and a line break previews as exactly 4 rows: 2 created, 1 updated, 1 unchanged, and `derivedCellsIgnored` 0 (Ticket 22.01; the template file has no derived columns); the whole report is compared exactly; nothing changed.
- **E2E-21-04** — the same rows as CSV, inline-string XLSX and shared-string XLSX (with a second sheet of invalid rows and a numeric `version`) give deeply equal previews; applying the XLSX creates the two Products with the exact text, renames P1, leaves P2 equal and ignores the second sheet.
- **E2E-21-05** — six rows, five invalid: `applied` false, `created` 1, the six problems in row and template-column order (the 161-character name cut to 160), and nothing imported (D3).
- **E2E-21-06** — missing, duplicate and extra headers (`IMPORT_COLUMNS_INVALID`); header only, `.txt` name, XLSX named `.csv`, CSV named `.xlsx` and invalid UTF-8 (`IMPORT_FILE_INVALID`); 1,001 rows (`IMPORT_TOO_MANY_ROWS`); a 3.5 MiB file (`INVALID_REQUEST`), each on preview and apply; a 1,000-row create preview is `200` with `created` 1000; nothing changed.
- **E2E-21-07** — a Moderator's price cells are ignored (`priceCellsIgnored` 2): P1 is renamed with its price and MRP kept and no Moderator `PRICE_CHANGED`; the new Product is `NEEDS_PRICE`, `404` on the public product route and absent from the public category page; `active` true with an ignored price is a `PRICE_REQUIRED` problem and creates nothing.
- **E2E-21-08** — hidden price columns and a formula price cell do not change a Moderator's prices; for an Admin the formula price cell is one `FORMULA` problem (its cached value unused); CSV text starting with `=` or `@` is `FORMULA`.
- **E2E-21-09** — the same id and bytes replay the stored report without writes; the same id with other bytes is `409 ID_CONFLICT`; a new id with the creating file is `409 IMPORT_ALREADY_APPLIED`; each new name exists once and one `catalog_imports` row holds the file's hash; an update-only file applied twice is `updated` 1, then `unchanged` 1 without a new history entry.
- **E2E-21-10** — a row built before a Moderator's edit is a `STALE` problem and the edit is kept; a file from the fresh version applies, adds one `CATALOG_UPDATED` entry by the importing Admin, and its `product_changes.request_id` and `catalog_imports.request_id` equal the response `X-Request-ID`.
- **E2E-21-11** — macro, zip bomb, 300 entries, duplicate entry, DOCTYPE, legacy XLS, PNG named `.xlsx`, an unclosed CSV quote and a 70,000-character cell are each `400 IMPORT_FILE_INVALID` within 5 s with a body under 512 bytes, on preview and apply, changing nothing; a normal preview and readiness (`UP`) still work; the marker in file names and cells never reaches `apiLogPath`.
- **E2E-21-12** — for selling price above MRP, activating an unpriced Product, empty Sale unit, Medicine without generic name or dosage form, Equipment with a dosage form, a move to an inactive Category and a Moderator price change, the single edit and the import row are both refused (the Moderator's price cell ignored) and the Product is deeply equal before and after.
- **E2E-21-24** — a Moderator demoted with `removeRole` gets `403 ACCESS_DENIED` on the next preview with the same token; an Admin changed to Moderator (`removeRole` then `grantRole`) applies a renaming row with a new price: `priceCellsIgnored` 1, price unchanged.

Row builders, `freshRow`, `productsNamed`/`onlyProductNamed`, `syntheticMedicine` and `sessionTables` come from [`catalogImportSupport.ts`](catalogImportSupport.ts.md). E2E-21-12 expects `PRICE_ABOVE_MRP` on column `mrp` (plan §4.0.2).

## Local helpers

`importRowsForFile(file)` counts `catalog_imports` rows by the file's SHA-256 and `changesWithRequestId(productId, requestId)` lists a Product's change types written under one request id; both check the run schema and their inputs before building SQL.

## Verification

Written in T1 before the feature exists, so every test fails first (the unknown routes are answered `403 ACCESS_DENIED`). Run with `npm run test:browser -- --grep "@t21-T4|@t21-T6"` inside a plan §2.5 browser run.
