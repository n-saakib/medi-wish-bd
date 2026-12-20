# `tests/localeSupport.test.ts`

Source: [`tests/localeSupport.test.ts`](../../tests/localeSupport.test.ts)

Ticket 65 U-F7, written test-first on 2026-12-20. Unit checks of the browser helpers in [`browser/localeSupport.ts`](browser/localeSupport.ts.md): the locale cookie shape, `expectDigitSet` (accepts a pure set, throws on mixed, wrong-set or digit-free text), the digit-class table and `comparableNumber`. Seven cases pass today; the catalog-read case fails until `messages/bn.json` exists (Ticket 65 T2).
