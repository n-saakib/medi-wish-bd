# `tests/cartQuote.test.ts`

Source: [`tests/cartQuote.test.ts`](../../tests/cartQuote.test.ts)

## Purpose

Node unit coverage for the [quote client](../src/lib/cartQuote.ts.md) (Ticket 23): the exact request body and path (U-F17); no cookie or `Authorization` (U-F18); a 50-line quote over 16 KiB and 12-digit totals (U-F19); each malformed quote is rejected (U-F20); a quote that does not match the request by length, order, id or quantity is rejected (U-F21); an upper-case requested id matches (U-F22); 400, 415 and 500 keep only code and status, and a network failure, a timeout and a cancellation become `REQUEST_FAILED` (U-F23); and `nextDhakaMidnight` is 18:00 UTC of `pricedOn`.
