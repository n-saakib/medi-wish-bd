# `PublicCartRequests.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicCartRequests.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicCartRequests.java)

Strict parser for the `POST /api/cart/quote` JSON body (Ticket 23, plan E2 and section 4.1). Every failure is an `InvalidCatalogException` naming only a field, so the API answers `400 INVALID_REQUEST` and never echoes the body.

- `parse(JsonNode)`, checked in this order: the body is an object with only `lines` (`CatalogRequests.object`); `lines` is a required array of 0 to `MAX_LINES` (50) items; every item passes `CatalogRequests.object(line, {productId, quantity})`, which also refuses `null`, array and scalar items (V1: the allow-list checks only the node it is given, so it runs per line); `productId` is a UUID string accepted by `CatalogRequests.uuid` (either case); `quantity` is required and non-null, an integral JSON number that fits an `int`, from 1 to `MAX_QUANTITY` (99); finally no `productId` appears twice, compared as parsed `UUID`s, so the upper- and lower-case forms of one id are duplicates.
- `Line(UUID productId, int quantity)`: one requested line, in request order.

A client price (`price`, `unitPrice`, `total`) or any other key is refused (AC4): prices come only from `CurrentPrices`. Unlike the search `page`, a missing or `null` quantity has no default; `"2"`, `true`, `2.0`, `1e2` and values beyond `int` are refused. Duplicate keys inside one JSON object follow Jackson's default (the last value wins), recorded through the real mapper by `PublicCartQuoteIT` IT-5.

Verification: `PublicCartRequestsTest` (U-B1 to U-B10, 11 tests); HTTP behavior in `PublicCartControllerTest` and `PublicCartQuoteIT`.

## Ticket 24 change (E14)

The class is now public with public `MAX_LINES`, `MAX_QUANTITY` and `Line`. `parse` keeps its rules and order but delegates to two new public helpers that the account cart reuses: `lines(JsonNode)` (the array of 0-50 strict lines without duplicates) and `quantity(JsonNode holder)` (the required integral 1-99 `quantity` of an object). The guest quote behavior is unchanged; `PublicCartRequestsTest` adds one case for the extracted helpers.
