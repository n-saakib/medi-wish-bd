# next.config.ts

Keeps standalone output, disabled powered-by header and no-store staff/admin headers. Image optimization accepts only the configured API public-image path, refuses same-origin paths and redirects, emits WebP at quality 75 and bounds source bodies to 4 MiB. Loopback fetching is enabled only for an exact loopback API origin. minimumCacheTTL 60 and maximumDiskCacheSize 0 preserve the accepted takedown bound without a server-side image copy.

## Ticket 20 memory-only fetch cache

`experimental: { isrFlushToDisk: false }` keeps the cached catalog reads only in Next's in-memory LRU (`cacheMaxMemorySize`, default 50 MB) and never writes `.next/cache/fetch-cache` (U5). Every catalog version or business date orphans the entries before it and Next never deletes fetch-cache files, so a disk cache would grow without bound; in memory, old entries leave when the LRU is full and a restart empties it. The flag is experimental and undocumented (only in Next's `config-schema.js`); `next build` lists it under "Experiments (use with caution)". `cacheMaxMemorySize` is left at its default and must never be `0` (that disables the cache). See [code architecture](code-architecture.md#ticket-20-catalog-data-cache).
