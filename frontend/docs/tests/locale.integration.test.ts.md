# `tests/locale.integration.test.ts`

Source: [`../../tests/locale.integration.test.ts`](../../tests/locale.integration.test.ts)

Ticket 65 integration case **N-65-01**, run by the Vitest `integration` project against the live test backend (`MEDI_WISH_API_URL`, required). It calls `GET /api/staff/products` with no Bearer, which answers `401 AUTHENTICATION_REQUIRED`, using `node:http` because Node's `fetch` always sends `accept-language: *` and so cannot leave the header out.

One table of three rows: no `Accept-Language`, `bn` and `en`. Each row checks:

- `401 AUTHENTICATION_REQUIRED` with exactly the keys `code`, `message` and `requestId`, a body under 512 bytes and a message of at most 200 characters.
- The `X-Request-ID` header equals the body `requestId`.
- `bn` gives a Bangla message (Bengali script) and `en` a printable-ASCII English one. Without the header the backend default answers: Bangla when `MEDI_WISH_TEST_API_LOCALE=bn`, English otherwise (the test cluster's pin).

A wildcard or an unsupported language is the backend's choice and is tested there: [`ApiErrorsTest`](../../../backend/docs/src/test/java/bd/mediwish/web/ApiErrorsTest.java.md) and [`ApiLocaleIT`](../../../backend/docs/src/test/java/bd/mediwish/catalog/ApiLocaleIT.java.md).

Starts nothing and writes nothing. Run with the backend up: `npm run test:integration` from `frontend/`.
