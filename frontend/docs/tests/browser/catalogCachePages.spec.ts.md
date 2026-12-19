# `tests/browser/catalogCachePages.spec.ts`

Source: [`../../../tests/browser/catalogCachePages.spec.ts`](../../../tests/browser/catalogCachePages.spec.ts)

Ticket 20 T5 page cases, in file order (not Playwright `serial`, so one red case does not skip the rest), on the cached site (port 3118) behind the counting adapter from [`catalogCacheSupport.ts`](catalogCacheSupport.ts.md). `afterAll` resets offers and stops the site and adapter.

- **E2E-20-07**: repeat views reuse the cached catalog reads; the version is read once per document request. The counted steps run in a JavaScript-off guest context, because each link prefetch of a dynamic route with `generateMetadata` adds one version read (accepted, U7); one JavaScript-on load is attached as `e2e-20-07-javascript-on-reads.json` (observation, not asserted). The guest context sends a synthetic cookie and `Authorization` with its Product page requests to the site (`probeSiteCredentials`); the case requires that the site received them and that none reached the adapter.
- **E2E-20-08**: a staff edit shows on the next load to a guest and to a signed-in Customer, with exactly one fresh read.
- **E2E-20-09**: deactivating a Product removes it everywhere on the next load; reactivating restores it.
- **E2E-20-10**: Category rename, deactivation and reactivation reach the nav, the list and the Category page. After each change the category bar must equal the API's current first eight active Categories plus All categories (`expectCurrentBar`), so the case stays correct when Categories from other cases, browsers or `--repeat-each` push its `0 0 …` Category out of the bar (then an annotation records it and the list and Category page carry the check). The case deactivates its Category in a `finally`. Timeout 240 s.
- **E2E-20-11**: Discount create, change and end update badges, prices and offers on the next load. Timeout 240 s.
- **E2E-20-12**: an import or a staff edit that moves a Product to another Category changes which Category Discount applies.
- **E2E-20-13**: a replaced image id appears in the server document on the next load (and the old id is gone); the image route keeps `public, max-age=60`.
- **E2E-20-14**: a new business date from the API (adapter `date-shift`) forces fresh reads with no write. Counted in a JavaScript-off context (U7): with JavaScript on, the Offers cards on `/` prefetch every offered Product, each a miss under the new date.
- **E2E-20-15**: client-side navigation after an edit shows the new data. It returns to its Category through the bar when the API lists it among the first eight, otherwise through All categories and the tile (annotated), and deactivates the Category in a `finally`. After the edit it counts only the edited Product's reads (adapter `path`): the JavaScript-on Offers cards on `/` prefetch every offered Product of the shared database (U7), each a miss under the new version.

The counting pattern is: warm the page, a reload with no edit reads the Product (or list) 0 more times, and the first reload after an edit reads it once. Tags: `@t20 @t20-T5 @t20-ui` plus cross-story tags. Needs port 3118 free.

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). After the offers read-count assertion a load makes exactly one `mostSold` read (an addition beyond the plan's list).
