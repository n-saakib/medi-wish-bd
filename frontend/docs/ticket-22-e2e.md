# Ticket 22 E2E development contract

Catalog CSV/XLSX export, branch `ticket-22-catalog-export` based on `00accb4`. The browser tests were written first (T1); the frontend (T3) and backend (T2, T4–T7) are implemented. Browser runs are recorded in the tracker; merge, push and deployment are separate.

## Accepted behavior

A signed-in Admin or Moderator opens **Products**, optionally applies filters, presses **Export**, picks **CSV** or **Excel (.xlsx)** and presses **Download export**. One file holds every Product matching the **applied** filters (no row cap, D3), with 15 fixed columns of stored fields only (D2), named and ordered as the Ticket 21 import template so the file imports again unchanged, text that cannot run as a formula in CSV, exact money text and no customer, order or credential data. The control lives on the Products list, not on the designed import/export page (D1). Everyone else is refused by `GET /api/staff/products/export` with the bounded `401`/`403` envelope.

## Coverage by acceptance and task

| Contract | Executable targets |
| --- | --- |
| AC1 fields, filters, formats, Sale Units | E2E-22-01–04, 22-08; frontend F-1, F-2, F-10 |
| AC2 authorization on every request; no Moderator price change | E2E-22-11–15, 22-28 |
| AC3 escaping, formulas, decimals, identifiers | E2E-22-05–07 |
| AC4 catalog data only; predictable name and encoding; not limited to a page | E2E-22-09, 22-16, 22-19; frontend F-3, F-4 |
| AC5 real browser → API → PostgreSQL | E2E-22-20–29 |
| Tickets 21 + 22 exchange: an exported file re-imports unchanged; formula-like text still refused | E2E-22-30–32 |
| Story U1 (frontend units) | `tests/catalogExport.test.ts` F-1–F-7; `tests/catalogPages.test.ts` F-8–F-14 |

Files: [`catalogExportApi.spec.ts`](tests/browser/catalogExportApi.spec.ts.md) (E2E-22-01–19), [`catalogExportUi.spec.ts`](tests/browser/catalogExportUi.spec.ts.md) (E2E-22-20–29), helpers [`catalogExportSupport.ts`](tests/browser/catalogExportSupport.ts.md) and their units [`catalogExportSupport.test.ts`](tests/catalogExportSupport.test.ts.md) (P-1–P-4). Tags: `@t22` plus one of `@t22-T3` … `@t22-T7`; E2E-22-11 and 22-20 are `@smoke`. The export-then-import round trip, [`catalogExchange.spec.ts`](tests/browser/catalogExchange.spec.ts.md) (E2E-22-30–32), is tagged `@t21 @t22 @regression`; E2E-22-30 is also `@smoke`.

Every test has a positive control that holds only once the feature exists: an Admin export answering `200` with the 15-column header, or the **Export** button. Before implementation the route was answered by `GET /api/staff/products/{id}` (`400` for an Admin), so a refusal alone would have passed. The red run is recorded in the ticket's tracker evidence.

## Frontend implementation (T3)

[`src/lib/catalogExport.ts`](src/lib/catalogExport.ts.md), [`ProductExportDialog`](src/catalog/ProductExportDialog.tsx.md) and the [Products page](src/catalog/ProductList.tsx.md) Export button; copy in [`messages/en.json`](messages/en.json.md), the `download` [icon](src/shell/Icon.tsx.md) and one [stylesheet](src/app/globals.css.md) selector.

2026-11-30, `00accb4` plus working tree, after the independent review fixes (native-close sync, unmount guard, exact media type, dialog description and added regressions): `npm run verify` passed lint (zero warnings), typecheck, 1,149 unit tests in 44 files and the production build. The browser suites were not run by this task.

## Development gates

From the worktree's `frontend`, with tools activated, the 55433 UTF-8 test cluster and a per-run role (implementation plan §2.2), and ports `18115`/`3115` free (check first; never stop another session's process):

```powershell
npm run verify
npm run test:unit -- catalogExportSupport
npm run test:browser -- --grep "@t22"
npm run test:browser -- --grep "@t22-T6"
npm run test:browser -- --grep "@smoke"
```

## Remaining obligations

None for this story: the backend tasks, the full Chrome and Edge browser run (29 Ticket 22 cases) and the T8 demonstration passed on 2026-12-01 and are recorded in the ticket's tracker evidence. The manual check in desktop Excel was not done. Import (Ticket 21), derived price and Discount columns (Ticket 22.01) and object-storage delivery (Ticket 57) are out of scope.

Ticket 22.01 changes the shared helpers: `HEADERS` now has 20 names (the 15 stored ones, then five `derived.*`), `expectedRow` adds the derived cells, and E2E-22-17 is renamed to "a Discount changes the derived columns, not the stored price". See [ticket-22.01-e2e.md](ticket-22.01-e2e.md).
