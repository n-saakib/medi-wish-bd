# `src/lib/digits.ts`

Source: [`src/lib/digits.ts`](../../../src/lib/digits.ts)

## Purpose

Typed numeric fields (mobile numbers, Tracking Numbers, money amounts, quantities and the percent, collection and refund values) accept the Bengali digits ০–৯ typed on a Bangla keyboard and keep their value in Latin digits (Ticket 65, plan 4.4). The API normalises the same digits again at its own boundary; stored values and API contracts stay Latin.

## Exports

- `latinDigits(text)`: maps U+09E6–U+09EF to `0`–`9` and changes nothing else, so letters, joiners, other Bengali characters and other scripts (Arabic-Indic, fullwidth digits) are left as they are and are still refused by the existing checks.
- `digitHandlers(set)`: `{ onChange, onCompositionEnd, onBlur }` for a controlled `<input>`. Outside an IME composition a change stores the Latin text; the Latin text is written into the field itself and the caret is put back (the map keeps the length), so typing in the middle of a value does not jump to the end. While `isComposing` is true the raw text is stored untouched, because replacing it would cancel the composition; `compositionend` ends it in Latin, and `blur` is the net for a browser that skips `compositionend`. `compositionend` and `blur` call `set` only when the Latin text differs from the field's text, so a Tab through an unchanged field does not run the caller's `set` side effects (clearing a field error or `aria-invalid`, resetting form-level errors); `onChange` still stores every edit.

## Use cases and boundaries

Validation and request bodies read `latinDigits(value)`, never the raw state, so a value still mid-composition is never validated or sent in Bengali digits. Used by the registration, profile, address, checkout and guest-order mobiles, both Tracking Number fields, the add-to-cart and revision quantities, the Product MRP and selling price, the Discount value and the collection and refund amounts. Password fields (including the guest password), recovery codes, usernames, emails, notes and **search text** never use it.

## Verification

`tests/digits.test.ts` (U-F12) and `tests/digitInputs.test.tsx` (U-F13).
