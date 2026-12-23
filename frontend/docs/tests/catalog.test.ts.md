# `tests/catalog.test.ts`

Source: [`tests/catalog.test.ts`](../../tests/catalog.test.ts)

Focused unit coverage for the catalog client boundary: exact two-decimal money projection and grouping, malformed response rejection, required new selling price for price history and boolean before/after values for review history, legitimate Created/initial-price null fields and a review-flag change, bounded `INVALID_RESPONSE` errors with the existing safe copy mapping, the default 16 KiB versus catalog 256 KiB JSON bound, exact paisa from `moneyCents` (Ticket 69 G69-12: an ordinary value, one paisa and a refused three-decimal text), collection of active category pages, and the Admin-only pricing URL/body separation. The tests inject an authenticated fetch callback and require no server.

## Ticket 16

Ticket 16 fixtures include effectivePrice and appliedDiscount. Tests cover valid current-price metadata, null/malformed price rejection and typed derived discount history distinct from stored events.

A review regression rejects a targetType array in appliedDiscount, checking the valid control, pure Product projection rejection and client INVALID_RESPONSE; the shared value parser's enum arrays are covered in [`discounts.test.ts`](discounts.test.ts.md).

## Ticket 65

U-F6: `formatTaka(amount, symbol, locale)` renders `bn` with Bengali digits and lakh grouping (`৳১,০৪,০০০.৫০`, `৳১২,৩৪,৫৬৭.৮৯`); `en`, passed or omitted, keeps thousands grouping.
