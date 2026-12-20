# `messages/bn.json`

Source: [source](<../../messages/bn.json>).

## Purpose

The Bangla catalog served when the request locale is `bn` (the default). [`src/i18n/request.ts`](../src/i18n/request.ts.md) imports it.

## Status (Ticket 65 T3)

The full Bangla translation: the same 1,398 keys, namespaces and order as [`en.json`](en.json.md), written to the Ticket 65 glossary and style (polite **আপনি** voice, brand `Medi Wish` and the ৳ sign kept, one term per concept). Rules the parity test enforces:

- Argument names, plural and select options and rich tags (`<b>`, `<link>`) are those of English; plural branches keep `=0`, `one` and `other`.
- `{x, number}` (or `#` in a plural) appears on exactly the numeric pairs of the [fixture](../tests/fixtures/messageNumericArguments.json.md), so counts, pages and percents print in Bengali digits; money, date, time and mobile arguments stay `{x}` because the code already formats them (`{x, number}` on those would print `NaN`).
- ASCII digits stay only in the fixture's format examples (`125.50`, tracking and promo codes, `+880 1711-000000`); limits and ranges in prose use Bengali digits.
- Every value holds Bengali script except the fixture's identical-in-both keys: the brand, currency signs, placeholders, a dash, `CSV`, structure-only messages such as `{count}/500`, `catalog.discountChipPercentage`, `catalog.discountChipFlat` and `staffOrders.refund.earlierItem` (pure argument layouts), and the two `language` names, each in its own script.

A missing key shows its key path and is never filled in from English. Ambiguous drafting choices and the terms added to the glossary are recorded in the Ticket 65 translation evidence (`65.T3-ambiguities.md`).

## Consistency pass (Ticket 65 T3)

A separate reviewer pass aligned one Bangla word per concept across namespaces (65 values changed; the list is in the Ticket 65 evidence `65.T3-consistency-changes.md`): `অবস্থা` for status (never `স্ট্যাটাস`), `রিলোড করুন` for Reload, `নেভিগেশন পথ` for Breadcrumb, one `*.showing` pattern (`{start}–{end} দেখানো হচ্ছে (মোট {total})`), `ইতিমধ্যে` for "already", `পরিবর্তিত হয়েছে` for "changed", `কার্যকর হয়েছে` for "went through", `সাথে` (not `সঙ্গে`), `এখনও`/`কখনও`, `জন্মতারিখ`, `আইটেম` for order contents, `টিম`, and ranges written `X থেকে Y পর্যন্ত`. Counters keep a space before `টি`; people use `জন`; a hyphen joins `-এর`/`-এ`/`-কে` only to a Latin, digit or placeholder value.

## Verification

`tests/messagesParity.test.ts` (U-F3) compares this file with `en.json` under the fixture and formats every message with synthetic arguments; `tests/i18nRequest.test.ts` checks that it is served for `bn` and holds the frozen `language` keys.
