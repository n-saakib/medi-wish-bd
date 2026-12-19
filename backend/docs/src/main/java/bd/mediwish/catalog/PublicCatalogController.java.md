# PublicCatalogController.java

`GET /api/categories`, `GET /api/categories/{id}/products` and `GET /api/products/{id}` delegate to the read-only public catalog service and serialize its public projection records. The category-page API uses zero-based `page` indexes and a fixed size of 24. Missing `page` means 0; only `0` or a nonzero decimal without leading zeros and with at most nine digits is accepted. Repeated, malformed and past-last pages share the bounded `404 NOT_FOUND` response.

The adapter ignores unknown query parameters, accepts the same case-insensitive UUID form as the inherited price API, and maps malformed identifiers to the same 404 before calling the service. The controller neither authenticates nor reads a bearer header; its four GET routes are explicitly permitted in `SecurityConfiguration`. The service owns active/price filtering and data consistency. There is no worker, retry or external adapter.

`GET /api/discounted-products` (Ticket 18) takes no parameters, ignores any query string, and returns `PublicDiscountedProducts` (`{"items":[...]}`, 0 to 5 cards; the empty case is `200 {"items":[]}`). `Cache-Control: no-store` and `X-Request-ID` come from the shared web layer.

`GET /api/most-sold-products` (Ticket 49) takes no parameters, ignores any query string (the frontend appends the catalog version) and returns `PublicMostSoldProducts` (`{"items":[...]}`, 0 to 10 cards in rank order; `200 {"items":[]}` before the first run or when every ranked Product is unlisted). It exposes no units, window or run time.
