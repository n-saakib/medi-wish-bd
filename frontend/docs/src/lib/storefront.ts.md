# `src/lib/storefront.ts`

Source: [`src/lib/storefront.ts`](../../../src/lib/storefront.ts)

## Purpose and behavior

Server-only anonymous catalog reads and public projections. The module keeps only category, card, price, image and Product-detail fields the storefront renders; it rejects malformed or unsafe metadata and caps each public JSON body at 256 KiB. Requests omit credentials and use the shared ten-second no-store API boundary. Category-page and Product responses must carry the same resource ID that was requested; a mismatched but otherwise valid response becomes an invalid-response error instead of rendering or canonicalizing the wrong resource. A 404 becomes not-found only when its bounded `NOT_FOUND` body carries the same valid request UUID as `X-Request-ID`; other failures remain errors. `projectPublicDiscountedProducts()` and the client's `discountedProducts()` read `GET /api/discounted-products` (Ticket 18): `{items}` with at most five public cards, each with a non-null `price.discount`, kept in API order; a longer list, a missing discount or any malformed card makes the whole body invalid rather than being trimmed. The API origin is read per call from `MEDI_WISH_SERVER_API_URL`, then `NEXT_PUBLIC_MEDI_WISH_API_URL`, then loopback.

## Verification

[`storefront.test.ts`](../../tests/storefront.test.ts.md) covers projections, request privacy/options, body/error limits, correlated 404s, response-ID binding and API-origin precedence. They pass in `npm run verify` (2026-10-20, working tree on `c63359c`, 1,024 unit tests). Ticket 18 cases FU-01…FU-07 cover the offers projection and client read.

## Ticket 19 card projection move

The card types, `publicCatalogMaxJsonBytes`, the id pattern and the image, price and card guards moved unchanged to the browser-safe [`publicCards.ts`](publicCards.ts.md), so the browser search client can reuse them. This module keeps `import 'server-only'`, imports them from there and re-exports the card, image and price types and the size constant that existing modules import from it. The response `requestId` is checked with the same `publicIdPattern`.
