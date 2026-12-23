# `tests/browser/catalogCache.spec.ts`

Source: [`../../../tests/browser/catalogCache.spec.ts`](../../../tests/browser/catalogCache.spec.ts)

## Purpose

Cached catalog views. A second `next start` on port 3118 reads the API through a counting adapter: after warming, a reload without an edit reads nothing and the first reload after an edit reads once. Next's data cache is only real in the built server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-20-07 | Chrome | Repeat views reuse cached reads, one version read per document request, and no browser credential reaches the API. |
| E2E-20-08, 20-13, 20-25, `@smoke` | Chrome | A Product edit (one version bump, visible within 20 s) and an image replacement show on the next load to a guest and a signed-in Customer. |
| E2E-20-09 | Chrome | A deactivated Product disappears and a reactivated one returns on the next load, for a guest and a signed-in Customer. |
| E2E-20-10 | Chrome | A Category rename, deactivation and reactivation reach the nav, the list and the Category page. |
| E2E-20-11, 20-12, 20-14 | Chrome | Discount changes, a move by import or staff edit, and a new business date update prices and offers. |
| E2E-20-15 | Chrome | Client-side navigation after an edit shows the new data. |
| E2E-20-19, 20-20, 20-21 | Chrome | Signed-in, staff and admin documents are not shareable; a guest receives no private data; only the five public reads are keyed; nothing is cached on disk. |
| E2E-20-05, 20-23 | Chrome | The API ignores any `cv`; a browser's `cv` cannot poison the site's cache. |
| E2E-20-16, 20-24 | Chrome | A failed version read serves current data uncached with one warning and no catalog text in the logs; caching resumes. |
| E2E-20-17 | Chrome | With the whole API down, no cached page is served as current. |
| E2E-20-18 | Chrome | A site restart starts empty and never serves an older key. |
| E2E-20-29 | Chrome | A malformed `200` for a cached read is never shown or pinned. |

## Data and limits

- One file, in order, on one worker: `beforeAll` starts the adapter and the cached site, and version numbers are global. Port 3118 must be free.
- The business-date step runs last in its case, in its own context, and puts the adapter back to `pass`.
- Time limits: 240 s for the Category and Discount cases, 180 s for the privacy case, 300 s for the restart.
- `afterAll` ends the active Discounts and stops the site and adapter.
- The version API, bump rules, rollback and timeout are backend and unit tests.
- Helpers: [`catalogCacheSupport.ts`](catalogCacheSupport.ts.md), [`storefrontSupport.ts`](storefrontSupport.ts.md).
