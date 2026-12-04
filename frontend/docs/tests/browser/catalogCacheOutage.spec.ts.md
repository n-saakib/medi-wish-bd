# `tests/browser/catalogCacheOutage.spec.ts`

Source: [`../../../tests/browser/catalogCacheOutage.spec.ts`](../../../tests/browser/catalogCacheOutage.spec.ts)

Ticket 20 T6 failure and recovery cases, in file order (not Playwright `serial`, so one red case does not skip the rest), on the cached site (port 3118) behind the counting adapter.

- **E2E-20-16** (once each for `version-500`, `version-malformed`, `version-down`): pages show current data uncached (one Product read per reload, no error page), and caching resumes after recovery; no API log line leaks catalog data and the site writes the E9 WARN exactly once.
- **E2E-20-17**: when the whole API is down, the page is the error page, never cached catalog content; it recovers on the next load.
- **E2E-20-18**: a restarted site starts with an empty cache, and an edit made while it was down is read once after restart.
- **E2E-20-28**: with `UPDATE` on `catalog_version` revoked from the run role, a staff edit answers the 500 envelope and is rolled back; after the grant is restored a retry bumps once. The test restores the grant itself and rethrows its own failure first (a GRANT error surfaces only if the test passed); an `afterEach` restores it again if still pending, only when `to_regclass` finds `catalog_version`.
- **E2E-20-29**: after a no-edit reload proves the warmed Product is reused, a malformed 200 for a Product read is a server error and is read exactly three times (pinned in T6 from the observed count on Chrome and Edge: metadata and page each load the Product; one upstream miss, one cached bad 200, and one `no-store` retry each; the count is also attached); it is never shown or pinned: after recovery exactly one read shows the new data.
- **E2E-20-30**: a slow version read (adapter `version-slow`, delay 2.8 s) times out; the page renders current data within 8 s, uncached, and caching resumes. The 2.8 s delay means a site timeout of 3 s or more would let the version read succeed and fail the "reads the Product again" step.

Tags: `@t20 @t20-T6 @t20-ui @regression` (E2E-20-28 also `@cross-14-20`). Needs port 3118 free; E2E-20-18 restarts the site and allows 300 s.
