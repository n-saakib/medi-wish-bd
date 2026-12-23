# `tests/mostSold.test.ts`

Source: [`tests/mostSold.test.ts`](../../tests/mostSold.test.ts)

## Purpose

U-F2 of Ticket 49: the planned `src/lib/mostSold.ts`. `loadStaffMostSold(session)` makes one `GET /api/staff/most-sold` with no query; `projectStaffMostSold(value)` refuses more than 12 items, non-positive or non-integer units, increasing units, a partial null set and a window that is not exactly 30 inclusive days, and accepts the never-calculated body (all null, no items).

Written test-first on 2026-12-19; passes with `src/lib/mostSold.ts`.

Ticket 69: the staff contract examples of the deleted `mostSoldContract.test.ts` are read here; the public ones are read in [`storefront.test.ts`](storefront.test.ts.md).
