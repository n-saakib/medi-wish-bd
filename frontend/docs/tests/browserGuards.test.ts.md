# `browserGuards.test.ts`

Source: [`../../tests/browserGuards.test.ts`](../../tests/browserGuards.test.ts)

Unit checks of the small guards of the browser specs, with no server. One top-level `describe` per helper:

- [`localeSupport.ts`](browser/localeSupport.ts.md): `expectDigitSet` fails on mixed, wrong-set or digit-free text, and a missing message key is an error.
- [`banglaRoutes.ts`](browser/banglaRoutes.ts.md) (Ticket 65 U-F9): exactly one well-formed row per `page.tsx`, `error.tsx` and `not-found.tsx` under `src/app`.
- [`diagnostics.ts`](browser/diagnostics.ts.md): one line per call, and a name or value that could be page text is replaced whole.

Run with `npx vitest run --project unit tests/browserGuards.test.ts`.
