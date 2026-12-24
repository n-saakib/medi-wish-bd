# Ticket 22 E2E development contract

Catalog CSV/XLSX export, branch `ticket-22-catalog-export` based on `00accb4`. The browser tests were written first (T1); the frontend (T3) and backend (T2, T4–T7) are implemented. Browser runs are recorded in the tracker; merge, push and deployment are separate.

## Accepted behavior

A signed-in Admin or Moderator opens **Products**, optionally applies filters, presses **Export**, picks **CSV** or **Excel (.xlsx)** and presses **Download export**. One file holds every Product matching the **applied** filters (no row cap, D3), with 15 fixed columns of stored fields only (D2), named and ordered as the Ticket 21 import template so the file imports again unchanged, text that cannot run as a formula in CSV, exact money text and no customer, order or credential data. The control lives on the Products list, not on the designed import/export page (D1). Everyone else is refused by `GET /api/staff/products/export` with the bounded `401`/`403` envelope.

## Coverage by acceptance and task

| Case | Spec | Tags | Projects |
| --- | --- | --- | --- |
| E2E-22-21: keyboard export of the applied filter as Excel with derived prices | [`catalogExchange.spec.ts`](tests/browser/catalogExchange.spec.ts.md) | `@t22`, `@smoke` | both |
| E2E-2201-23: an exported file imports unchanged | `catalogExchange.spec.ts` | `@t21`, `@t22` | both |
| E2E-14-42: the export dialog at phone and desktop widths | [`catalogAdmin.spec.ts`](tests/browser/catalogAdmin.spec.ts.md) | `@t14`, `@t22` | both |

Ticket 71 merged the export browser specs into these cases. The API rules (E2E-22-01 to 19) are backend tests. Frontend units are in `tests/catalogExport.test.ts` and `tests/catalogPages.test.ts`. The helpers are [`catalogExportSupport.ts`](tests/browser/catalogExportSupport.ts.md), unit-tested by [`catalogHelpers.test.ts`](tests/catalogHelpers.test.ts.md) (P-1–P-3).

The first browser tests each had a positive control that holds only once the feature exists: an Admin export answering `200` with the 15-column header, or the **Export** button. Before implementation the route was answered by `GET /api/staff/products/{id}` (`400` for an Admin), so a refusal alone would have passed. The red run is recorded in the ticket's tracker evidence.

## Frontend implementation (T3)

[`src/lib/catalogExport.ts`](src/lib/catalogExport.ts.md), [`ProductExportDialog`](src/catalog/ProductExportDialog.tsx.md) and the [Products page](src/catalog/ProductList.tsx.md) Export button; copy in [`messages/en.json`](messages/en.json.md), the `download` [icon](src/shell/Icon.tsx.md) and one [stylesheet](src/app/globals.css.md) selector.

2026-11-30, `00accb4` plus working tree, after the independent review fixes (native-close sync, unmount guard, exact media type, dialog description and added regressions): `npm run verify` passed lint (zero warnings), typecheck, 1,149 unit tests in 44 files and the production build. The browser suites were not run by this task.

## Development gates

From the worktree's `frontend`, with tools activated, the 55433 UTF-8 test cluster and a per-run role (implementation plan §2.2), and ports `18115`/`3115` free (check first; never stop another session's process):

```powershell
npm run verify
npm run test:unit -- catalogHelpers
npm run test:browser -- --grep "@t22"
npm run test:browser -- --grep "@smoke"
```

## Remaining obligations

None for this story: the backend tasks, the full Chrome and Edge browser run (29 Ticket 22 cases) and the T8 demonstration passed on 2026-12-01 and are recorded in the ticket's tracker evidence. The manual check in desktop Excel was not done. Import (Ticket 21), derived price and Discount columns (Ticket 22.01) and object-storage delivery (Ticket 57) are out of scope.

Ticket 22.01 changed the shared helpers: `HEADERS` now has 20 names (the 15 stored ones, then five `derived.*`). See [ticket-22.01-e2e.md](ticket-22.01-e2e.md).
