# `PublicSearchRequests.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicSearchRequests.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicSearchRequests.java)

Strict parser for the `POST /api/products/search` JSON body (Ticket 19, P6, P7, P12). Every failure is an `InvalidCatalogException` naming only the field, so the API answers `400 INVALID_REQUEST` and never echoes the search text.

- `parse(JsonNode)`: an object with only `q`, `categoryId`, `price`, `sort`, `page`; `q` a required string; `categoryId` a UUID string in either case or `null`; `price` and `sort` exact enum names (absent or `null` give `ANY` and `BEST_MATCH`); `page` an integral JSON number 0–9 (absent or `null` give 0).
- `normalize(String)`: rejects any character below U+0020, collapses runs of whitespace and Unicode separators (including the non-breaking space) to one space, trims, lower-cases with `Locale.ROOT`, then requires 2–100 characters. The whole string is matched as one query (no per-word AND).
- `escapeLike(String)`: escapes the backslash first, then `%` and `_`, for SQL `escape '\'`.
- `Search`: the normalized request. `prefix()` and `contains()` add the wildcards outside the escaped text; `fuzzy()` is true from 4 characters, `searchDescription()` from 3.
- `PriceBucket`: inclusive two-decimal bounds passed to SQL as text: `ANY` none, `UNDER_100` max `99.99`, `FROM_100_TO_500` `100.00`–`500.00`, `OVER_500` min `500.01`.
- Constants: `SIMILARITY_THRESHOLD = 0.45` and `FUZZY_MIN = 4`; the threshold separates the typo and negative fixtures of `PublicSearchRelevanceIT`, and shorter queries have too few trigrams to typo-match without noise. The threshold is the only `double` in the feature.

Separators are replaced before trimming, so a leading or trailing non-breaking space is removed too.

Known limitation: Java `Locale.ROOT` lower-casing turns the Turkish dotted capital `İ` into `i` plus a combining dot, while PostgreSQL `lower()` under the database collation may produce a different form, so such a query can miss a substring tier and rely on fuzzy matching.

Verification: `PublicSearchRequestsTest` (13 unit tests); HTTP behavior in `PublicSearchControllerTest` and `PublicSearchIT`.
