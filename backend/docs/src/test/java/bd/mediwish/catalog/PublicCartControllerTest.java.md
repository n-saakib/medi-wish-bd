# `PublicCartControllerTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartControllerTest.java)

MockMvc tests of `POST /api/cart/quote` over `WebTestFixtures.catalogMvc` with a mocked `PublicCartService` (Ticket 23 T4): an upper-case id is parsed to the same `Line` and the response is exactly the section 4.2 JSON (AVAILABLE line with image and Discount, UNAVAILABLE line with explicit nulls, summary, `pricedOn`) with `no-store`, `X-Request-ID` and no `Set-Cookie`; a client `price` key, quantity 0, a bad id, an unknown top-level key, truncated JSON and an empty body are `400 INVALID_REQUEST` before the service, without echo; a `text/plain` body is `415 INVALID_REQUEST`. 3 tests.
