# `tests/diagnostics.test.ts`

Source: [`../../tests/diagnostics.test.ts`](../../tests/diagnostics.test.ts)

Unit tests of [`recordDiagnostic`](browser/diagnostics.ts.md) with a temporary file: one line per call with route files, rule names, message keys and numbers; a sentence, markup, email, Bangla text, line break, empty or over-long value (or an unusual field name) is replaced whole by `other`; and nothing is written without `MEDI_WISH_BROWSER_DIAGNOSTICS`.

Run from `frontend/`: `npx vitest run --project unit tests/diagnostics.test.ts`.
