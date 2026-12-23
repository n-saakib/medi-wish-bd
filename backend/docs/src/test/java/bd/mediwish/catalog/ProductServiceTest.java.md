# `ProductServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductServiceTest.java)

`ProductService` with synthetic staff and mocked persistence.

- Writes and their history use microsecond timestamps and mark the catalog changed once each; a price change records the old and new selling price; editing another field keeps an inactive Category without a lookup, and moving needs an existing, active one.
- A Moderator cannot price; an unpriced Product cannot become or be created active; an identical retry precedes the version check; a changed edit at an old version is stale. No replay or refusal writes or marks.
- Blank Equipment dosage is never an identical retry.
- List prices one batch; detail maps the selling price and the winning Product or Category Discount and merges history newest first, stored rows first, capped at 20.
- The import commands make the same entity calls, history and marks as the view commands without reading a view, keep the retry, stale and permission rules, and each refuses to run outside a transaction.
- A new Product marks the catalog; a same-ID replay does not, and a create that stored nothing is refused on `categoryId` without history.
- The search pattern is a lower-case literal `LIKE` expression.
