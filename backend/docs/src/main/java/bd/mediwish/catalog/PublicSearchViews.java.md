# `PublicSearchViews.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicSearchViews.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicSearchViews.java)

Holds `PublicSearchPage(items, page, size, totalItems)`, the `200` body of `POST /api/products/search`. `items` are the unchanged Ticket 17 `PublicProductCard` objects, copied into an immutable list; `size` is always 24; `totalItems` is the true match count, also when the requested page is past the last match. The query text is not part of the response. The empty `PublicSearchViews` class only keeps the file name aligned with `PublicCatalogViews`.
