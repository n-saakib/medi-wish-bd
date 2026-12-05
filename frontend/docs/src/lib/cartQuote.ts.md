# `src/lib/cartQuote.ts`

Source: [`src/lib/cartQuote.ts`](../../../src/lib/cartQuote.ts)

## Purpose and behavior

Browser client for `POST /api/cart/quote` (Ticket 23, §4.2). `requestCartQuote(lines, signal, options)` sends exactly `{"lines":[{productId,quantity}]}` (no price, name or Sale Unit) in the JSON body of an anonymous request (`credentials: 'omit'`, no `Authorization`), through `apiRequest` (10-second timeout, caller cancellation, `no-store`). A non-200 answer becomes the bounded `ApiError`; the body is read up to 256 KiB.

`projectCartQuote(value, requested)` accepts a quote only when its lines answer the request one for one (length, order, lower-cased id, quantity). AVAILABLE lines need a product (name ≤160, generic name ≤200 or `null`, Sale Unit ≤80, image or `null`), a public price (7-digit money) and 12-digit `lineTotal`/`lineSaving`; UNAVAILABLE lines need explicit `null` product, price and totals. The summary needs 12-digit `items`/`saving` and counts that match the lines; `pricedOn` must be a real calendar date. Unknown keys are dropped.

`nextDhakaMidnight(pricedOn)` is the instant the quoted day ends in Asia/Dhaka (UTC+6, no daylight saving): `pricedOn` at 18:00 UTC.

Exports the types `QuoteRequestLine`, `CartProduct`, `QuoteLine` and `CartQuote`.

**Ticket 24.** The line and summary checks are shared with the account cart: `projectCartLines(value)` validates a cart body on its own (at most 50 lines, unique lower-case ids, quantities 1–99, summary counts matching the lines), and `projectCartQuote(value, requested)` adds the line-for-line match with the request. [`accountCart.ts`](accountCart.ts.md) uses `projectCartLines`.

## Verification

[`cartQuote.test.ts`](../../tests/cartQuote.test.ts.md) (U-F17–U-F23).
