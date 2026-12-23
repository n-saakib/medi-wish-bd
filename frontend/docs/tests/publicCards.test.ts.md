# `tests/publicCards.test.ts`

Source: [`tests/publicCards.test.ts`](../../tests/publicCards.test.ts)

## Purpose

Unit coverage for the browser-safe card projection in [`publicCards.ts`](../src/lib/publicCards.ts.md) (Ticket 19). It accepts a valid card (with and without image and generic name) and drops unknown fields, rejects one broken field per case (upper-case id, over-long name, generic name type, Sale Unit, image origin, size, blank alt text and alt text with a control character, money format, missing price, zero Discount), and checks the shared `nullableText` and `nonNegativeInteger` guards. The moved code is also still covered through [`storefront.test.ts`](storefront.test.ts.md), which passes unchanged.
