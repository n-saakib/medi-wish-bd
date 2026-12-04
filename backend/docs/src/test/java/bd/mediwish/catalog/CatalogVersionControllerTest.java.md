# `CatalogVersionControllerTest.java`

Ticket 20 T4 units through `WebTestFixtures.catalogMvc` with a mocked `CatalogVersion`: the exact JSON body (including `Long.MAX_VALUE` as a string), `Cache-Control: no-store`, a server `X-Request-ID` and no `Set-Cookie`; the version is read on every request and query parameters are ignored; the two failures the read can raise, `CannotGetJdbcConnectionException` (database unavailable) and `EmptyResultDataAccessException` (no version row), both give the existing `500 INTERNAL_ERROR` envelope. 3 tests.
