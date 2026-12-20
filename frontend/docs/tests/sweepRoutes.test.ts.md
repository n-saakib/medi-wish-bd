# `tests/sweepRoutes.test.ts`

Source: [`tests/sweepRoutes.test.ts`](../../tests/sweepRoutes.test.ts)

Ticket 65 U-F9. Globs `src/app` for `page.tsx`, `error.tsx` and `not-found.tsx` (37 files at drafting: 34 pages, `(store)/error.tsx`, `(store)/not-found.tsx`, root `not-found.tsx`) and requires exactly one row of [`banglaRoutes.ts`](browser/banglaRoutes.ts.md) per file and no row without a file. Rows must be well formed: dynamic `[param]` segments appear as `:param` tokens in the path, and every error or not-found row has a forced state. Passes today.
