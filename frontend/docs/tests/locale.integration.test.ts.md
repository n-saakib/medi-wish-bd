# `tests/locale.integration.test.ts`

Source: [`../../tests/locale.integration.test.ts`](../../tests/locale.integration.test.ts)

Ticket 65 integration case **N-65-01**, run by the Vitest `integration` project against the live test backend (`MEDI_WISH_API_URL`, required). It calls `GET /api/staff/products` with no Bearer, which answers `401 AUTHENTICATION_REQUIRED`, using `node:http` because Node's `fetch` always sends `accept-language: *` and so cannot leave the header out.

- Every `Accept-Language` (absent, `*`, `bn`, `en`, `fr`) answers 401 with the same body keys, a body under 512 bytes, a message of at most 200 characters and a `requestId`.
- `bn` gives a Bangla message (Bengali script); `en` gives a printable-ASCII English message that differs.
- An absent header, `*` and `fr` follow the backend default: Bangla when `MEDI_WISH_TEST_API_LOCALE=bn`, English otherwise (the test cluster's pin).
- The `X-Request-ID` header equals the body `requestId` in both languages.

Starts nothing and writes nothing. Run with the backend up: `npm run test:integration` from `frontend/`. Written test-first: the language cases are red until the backend resolves `Accept-Language` (Ticket 65 backend task).
