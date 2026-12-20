# `tests/messagesParity.test.ts`

Source: [`tests/messagesParity.test.ts`](../../tests/messagesParity.test.ts)

Ticket 65 U-F3 and U-F4, over [`messageCatalogs.ts`](messageCatalogs.ts.md).

- **U-F4 (comparer catches breakage)**: small in-test catalogs. A correct translation passes; a missing key, an extra key, an empty value, a renamed argument, a listed pair left as `{x}`, `{x, number}` on an unlisted money argument (reported, and it prints `NaN`), a fixture row naming a key or argument absent from English, a dropped `other`, a dropped `=0`, a `few` option, an extra select option, a dropped `<b>` tag, an ASCII digit and a value with no Bengali script are each reported by key and rule. A report never contains message text. These cases pass today.
- **U-F3 (real files)**: the committed fixture matches `en.json`; `bn.json` has exactly the keys of `en.json` with non-empty parseable values, the same argument names, plural and select options and tags; `{x, number}` appears on exactly the numeric pairs; ASCII digits only in the format examples and Bengali script everywhere else; every message formats with synthetic arguments of the recorded type without `onError` or `NaN`; and the same format check passes for English. Red until T2 creates `messages/bn.json`; the digit, script and `NaN` rules stay red on the T2 scaffold (a copy of English) until T3 replaces it with the translation, which is the first full parity run.
