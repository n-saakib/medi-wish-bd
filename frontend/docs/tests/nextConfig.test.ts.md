# tests/nextConfig.test.ts

Pins `experimental.isrFlushToDisk: false` in `next.config.ts` (Ticket 20 U5), so cached catalog reads stay in the in-memory LRU and are never written as fetch-cache files. The browser checks that no fetch-cache file appears (E2E-20-21, E2E-20-31) pass trivially if the directory is absent, so this unit test is what fails if the flag is removed.

Ticket 30 (D17) adds one case: `headers()` returns `Cache-Control: no-store` for `/track` and `/track/:path*`, so no browser or shared cache keeps a tracked Order page.
