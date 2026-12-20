# `tests/digits.test.ts`

Source: [`tests/digits.test.ts`](../../tests/digits.test.ts)

Ticket 65 U-F12 plus the handler cases, written test-first on 2026-12-20. Unit checks of `src/lib/digits.ts`:

- `latinDigits` maps only U+09E6..U+09EF to `0`..`9`; every other character (Latin digits, letters, Bengali letters, symbols) is unchanged; mixed text maps digit by digit.
- `digitHandlers(set)` returns `onChange`, `onCompositionEnd` and `onBlur`. While `isComposing` the raw value is stored and the field is not interrupted; outside composition the Latin value is stored and the caret restored with `setSelectionRange`; `compositionend` and `blur` store the Latin value only when it differs from the field text: an already-Latin value (including an empty one) never calls `set` on those events, while `onChange` still stores every edit.

Red until Ticket 65 T2 adds the module.
