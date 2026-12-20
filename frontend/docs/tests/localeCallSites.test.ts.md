# `tests/localeCallSites.test.ts`

Source: [`tests/localeCallSites.test.ts`](../../tests/localeCallSites.test.ts)

Ticket 65 U-F15, written test-first on 2026-12-20. A TypeScript-AST guard: every call to `formatTaka`/`formatSignedTaka` (third argument) and `formatDateTime`/`formatDate` (second argument) under `src/` passes a locale, and `formatMonth` takes a required locale. A fixture proves the guard flags a call without a locale.

The fixture-proof case passes today; the `src/` scan fails (85 call sites without a locale) and the `formatMonth` signature case fails, both until Ticket 65 T2.
