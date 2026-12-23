# `tests/productSearch.test.ts`

Source: [`tests/productSearch.test.ts`](../../tests/productSearch.test.ts)

## Purpose

Unit coverage for the browser search client [`productSearch.ts`](../src/lib/productSearch.ts.md) with a recording fake `fetch` (Ticket 19):

- the request is a `POST` to exactly `/api/products/search` with an empty query string, `credentials: 'omit'`, JSON content type, no `Authorization` header, and a body of the normalized `q` plus the four other fields;
- a valid page maps (unknown keys dropped); a wrong `size`, a different `page`, 25 items, duplicate card ids, a broken card, `totalItems` below the item count, non-list items and a body over 256 KiB are `INVALID_RESPONSE`;
- a `400` becomes an `ApiError` with code `INVALID_REQUEST` and no message text; a cancelled call is `REQUEST_FAILED`;
- `normalizeQuery` trims, collapses inner whitespace and empties a blank query; that case is kept is proved through the header box in [`digitInputs.test.tsx`](digitInputs.test.tsx.md).
