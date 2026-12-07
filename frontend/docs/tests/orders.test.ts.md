# `tests/orders.test.ts`

Source: [`tests/orders.test.ts`](../../tests/orders.test.ts)

## Purpose

Ticket 33 U-F1: unit coverage of the [Order history boundary](../src/lib/orders.ts.md) with `apiRoutes`, `orderRoutes` and a recording `authenticatedFetch`.

- Requests: the list path is exactly `/api/user/me/orders?page=N` and the detail path `/api/user/me/orders/{uuid}`; no Tracking Number enters a URL; a malformed id (text, upper case, braces, no hyphens, `..`, empty) is `notFound` with no request; `404` is `notFound`; a `500` keeps only its code; a page answer for another page number is `INVALID_RESPONSE`; a 50-line detail over 16 KiB is accepted and a body over 64 KiB refused.
- Projections: `placedAt` with 0, 3 and 6 fraction digits and an empty history are accepted; list and detail bodies are refused for an extra or missing key (top level, line, summary), an upper-case id, a bad Tracking Number, a status other than `PLACED`, a payment other than `COD`, bad money, a bad instant, more items than `size`, 0 or 51 lines, quantity 0 or 100, an over-long name, a non-11-digit mobile and an address with a line break.
