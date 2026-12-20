# `tests/fixtures/messageNumericArguments.json`

Source: [`tests/fixtures/messageNumericArguments.json`](../../../tests/fixtures/messageNumericArguments.json)

## Purpose

Committed, synthetic input of the catalog parity test (Ticket 65, [`messagesParity.test.ts`](../messagesParity.test.ts.md)). The test reads this file and the two catalogs and nothing else, so a clean clone or CI needs no planning file. It was built from the `t(...)` call sites in `src/`, not from a planning document.

## Parts

- `numericArguments`: one row per message key and argument, with `valueType` `number` (a JS number) or `integerString` (a plain digit string such as the discount percent). In `bn.json` these pairs, and only these, are written `{x, number}` (plural branches use `#` or `{x, number}`); every other argument, including the pre-formatted money, date, time and mobile strings (`{amount}`, `{price}`, `{total}` in `checkout.changed`, `{time}`, `{date}`, `{mobile}`), stays `{x}`, because `{x, number}` on a formatted string prints `NaN`. The same argument name can be numeric in one key and a money string in another (`{total}`), so the list is per key and argument. 87 rows at drafting; a numeric call site added later is added here with its message.
- `formatExampleKeys`: the keys whose Bangla value may keep ASCII digits because it shows a Latin format example to type or copy (`125.50`, `MW-7K3Q-92XD`, `316 or 316.50`, `+880 1711-000000`). Every other ASCII digit in a Bangla value is a parity failure; limits and ranges in prose are written in Bengali digits.
- `identicalInBothCatalogsKeys`: the keys whose Bangla value may equal the English one or hold no Bengali script (brand, currency sign, placeholders, a dash, `CSV`, structure-only messages such as `{count}/500`, the two language names, and three pure argument layouts with no wording: `catalog.discountChipPercentage`, `catalog.discountChipFlat` and `staffOrders.refund.earlierItem`, added in T3 because their Bangla value is the same `{target} −{value}`-style template as English).
- `keysAddedByT2`: allowlisted keys that `en.json` only gains when Ticket 65 T2 adds the `language` namespace (`language.switchToEnglish`, `language.switchToBangla`); the fixture-integrity check accepts them as absent until then.

## Rules

`checkFixture` fails a numeric row whose key is not in `en.json` or whose argument the English message does not use, a duplicate row, and an allowlist key absent from `en.json` (other than `keysAddedByT2`), so the fixture cannot rot silently. T3 extended the identical-in-both list by the three layout-only keys above and recorded it in the translation evidence (`65.T3-ambiguities.md`); no format-example key was added.
