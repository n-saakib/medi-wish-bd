# `ProductRepository.java`

JPA Product access: row-locked edits, stable paged search with literal percent/underscore matching, category/status/review filters, and one PostgreSQL insert-on-ID-conflict statement that only inserts under an active category. The public catalog read queries count, page and load only active priced Products; category pages order by lower-case name and ID and fetch the Category needed by the response in the same query.

`findNamesById` retrieves only product IDs and names in one scalar projection for discount target labels. It does not load Product entities or their categories, keeping query count bounded when targets belong to many categories.

## Ticket 19 search queries

`searchListedIds` and `countSearchListed` are native PostgreSQL queries over active priced Products (category activity ignored), optionally in one category passed as text. `SEARCH_SCORED` computes per row the current price (a correlated subquery over `discounts` that reproduces `PriceCalculator`: greatest saving, FLAT `amount`, PERCENTAGE `round(selling_price * percent / 100, 2)`, savings ≤ 0 or ≥ the selling price ignored, window by the bound `:today`), the match flags (name prefix; name, brand or generic contains; manufacturer contains or, from 3 characters, description contains; all with `escape '\'`) and the best `word_similarity` over name, brand, generic name and manufacturer. `SEARCH_MATCHES` turns them into tier 1–4 (tier 4 only from 4 characters and at the threshold); `SEARCH_FILTER` applies the inclusive price bounds. The ids query orders by current price for the price sorts, else by tier and fuzzy score, then `lower(name)`, then id, with `limit`/`offset`. Nullable values are bound as text and tested with `cast(:x as text) is null`. The `pg_trgm` functions (changeset `021`) resolve through the application role's search path; on the test clusters that is `public`.

`findWithCategoryByIdIn` loads one search page's Products with their Category (`join fetch`), so card building triggers no lazy Category statement.
