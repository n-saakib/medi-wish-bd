# `tests/cartQuote.integration.test.ts`

Source: [`../../tests/cartQuote.integration.test.ts`](../../tests/cartQuote.integration.test.ts)

Fixture-free Ticket 23 client integration against the real backend (plan T5). It requires `MEDI_WISH_API_URL` and calls the production `requestCartQuote` (which also runs `projectCartQuote`) with that base URL. Random Product ids match nothing, so the isolated test schema needs no catalog.

- An empty cart reads as an empty quote with a `0.00` summary and a `YYYY-MM-DD` `pricedOn`.
- Two unknown ids (quantities 3 and 99) come back in request order as `UNAVAILABLE` lines with explicit `null` product, price, line total and line saving, and a summary counting two unavailable lines.
- Quantity 0, quantity 100, one id in lower and upper case, and 51 lines each reach the client as an `ApiError` with code `INVALID_REQUEST` and status `400`; the message never contains the id.

The available path with real Products is proven by E2E-23-01 and `PublicCartQuoteIT`; malformed bodies the client never sends (client price keys, non-JSON) are covered by `cartApi.spec.ts` and the backend ITs. Run it with the integration project while an API listens on `MEDI_WISH_API_URL`.
