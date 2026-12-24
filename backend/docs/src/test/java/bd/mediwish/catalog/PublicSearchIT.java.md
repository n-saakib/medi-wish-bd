# `PublicSearchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchIT.java)

## Purpose

`POST /api/products/search` over real HTTP and PostgreSQL (Tickets 19 and 68). Tags: `integration`, `contract`, `security`, `regression`. Twelve tests:

- page shape, headers, defaults, the same body for any session or a bad token, the allowed origin and its preflight, markup and Unicode as data only;
- searched and unsearched fields; typo, partial and short queries; best-match order by tier, score, name and id;
- the category filter (a deactivated Category still filters by its id), price buckets and price sorts use the current price;
- every card price equals the price route's; pagination and caps;
- refusals are bounded and no search text reaches logs or bodies;
- wildcard and quote characters match literally;
- five statements whatever the cards, filters or sort;
- staff edits show on the next search, and unlisted Products never appear;
- overlapping searches during edits return consistent pages (its own application with a longer timeout).

The class owns its schema; each case seeds its own Products under a fresh word, so no case depends on method order. More refusal rows are in `PublicSearchRequestsTest`; relevance is in `PublicSearchRelevanceIT`.
