# `tests/catalogImport.integration.test.ts`

Real-backend Ticket 21 probes of `POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports`:

- Anonymous multipart requests on both routes get `401 AUTHENTICATION_REQUIRED` with the Bearer challenge, `no-store` and a request id that matches the error body.
- A self-registered synthetic Customer, signed in through the real session client, gets `403 ACCESS_DENIED` from both `createCatalogImportClient` calls. The file is a header-only CSV, so nothing could be imported even if authorization were wrong.

Run with `MEDI_WISH_API_URL` set to the isolated test backend: `npx vitest run --project integration tests/catalogImport.integration.test.ts`. No mocks or development database fixtures are used. Staff journeys are covered by `StaffCatalogImportIT` and the `@t21` browser tests.
