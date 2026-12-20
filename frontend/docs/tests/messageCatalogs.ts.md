# `tests/messageCatalogs.ts`

Source: [`tests/messageCatalogs.ts`](../../tests/messageCatalogs.ts)

## Purpose

Pure catalog checks of Ticket 65 (U-F3, U-F4), used by [`messagesParity.test.ts`](messagesParity.test.ts.md). It reads `messages/*.json` and the committed [fixture](fixtures/messageNumericArguments.json.md) and never a planning file. `intl-messageformat` (already in the lock tree through `use-intl`; listed as a devDependency since Ticket 65 T3) parses each message into an AST, and `use-intl/core` `createTranslator` formats it.

## Exports

- `readCatalogFile(locale)`: the parsed catalog, or `null` when `messages/bn.json` does not exist yet (the real-file tests then fail with one clear line instead of a collection error). `readFixture()`, `flattenCatalog(catalog)`.
- `compareCatalogs(en, bn, fixture)`: problems by key and rule, never by message text. Rules: `missing-key`, `extra-key`, `empty-value`, `parse-error` (a plural without `other` is one), `arguments-differ`, `numeric-argument-plain` (a listed pair written `{x}`, including `{count}` inside a plural branch), `number-on-unlisted-argument`, `plural-options` (only `one`, `other` and the English `=N` options; `other` present; every English `=N` kept), `select-options`, `tags-differ` (names and nesting), `ascii-digit` (literal text outside the format examples) and `no-bengali-script` (unless allowlisted as identical).
- `checkFixture(en, fixture)`: the fixture-integrity rules.
- `formatEveryMessage(locale, catalog, fixture)`: formats every key with synthetic arguments of the recorded type (a number, the integer string `'10'`, or the formatted string `৳১,০৪০.০০`) and reports `format-error` (any `onError`) and `nan-output`.
- `describeProblems(problems)`: `key: rule` lines for assertions.
