# `tests/browser/catalogCacheFreshness.spec.ts`

Source: [`../../../tests/browser/catalogCacheFreshness.spec.ts`](../../../tests/browser/catalogCacheFreshness.spec.ts)

Ticket 20 T7 measurements, in file order. Only correctness is asserted; the numbers are attached as evidence and no SLA is set.

- **E2E-20-27** (main site 3115): 20 renames, each followed by reloads until the heading shows the new name; asserts the first reload shows it every time (U3) and attaches `catalog-edit-freshness.json` (p50, max, reloads, revision, build id).
- **E2E-20-31**: 100 timed version reads on the API (each 200), then its own adapter and cached site on 3118, 100 renames each shown on the next load, resident memory of the site process before and after (`tasklist` on Windows, `ps` elsewhere), and no fetch-cache file; attaches `catalog-cache-resources.json`. Stops the site and adapter in `finally`; allows 300 s.

Tags: `@t20 @t20-T7 @t20-measure`.
