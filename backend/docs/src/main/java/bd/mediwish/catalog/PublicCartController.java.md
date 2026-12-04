# `PublicCartController.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicCartController.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicCartController.java)

`POST /api/cart/quote` (Ticket 23), `consumes = application/json`: reads a `JsonNode` body, parses it with `PublicCartRequests.parse` and returns `PublicCartService.quote`. Anonymous and CSRF-exempt through `SecurityConfiguration.PUBLIC_CART_QUOTE`; a Bearer header is ignored. Answers reuse the existing envelope: invalid body or unreadable JSON `400 INVALID_REQUEST`, other content types `415 INVALID_REQUEST`, body over 16 KiB `400 INVALID_REQUEST` (filter), `GET`/`HEAD` `401 AUTHENTICATION_REQUIRED`, `PUT`/`DELETE`/`PATCH` `403 ACCESS_DENIED` from the CSRF filter. `RequestCorrelationFilter` adds `Cache-Control: no-store` and `X-Request-ID`; the controller sets no header and no cookie.

Verification: `PublicCartControllerTest` (3 tests); route security in `CatalogSecurityTest`; real HTTP in `PublicCartQuoteIT`.
