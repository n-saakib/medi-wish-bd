# `src/storefront/catalogVersion.ts`

Source: [`src/storefront/catalogVersion.ts`](../../../src/storefront/catalogVersion.ts)

## Purpose and behavior

Server-only (Ticket 20, E6/E9). `loadCatalogKey()` reads `GET /api/catalog/version` through the storefront client's `catalogVersion()` and returns the catalog key `{generation}.{version}.{businessDate}` that [`loaders.ts`](loaders.ts.md) puts into every cached catalog read. It is wrapped in React `cache()`, so one document request makes one version read shared by `generateMetadata`, layout, page and not-found; each link prefetch is its own server request and adds one (accepted, U7). React `cache()` is the only dedupe, because `apiRequest` always passes an abort signal, which turns off Next's own fetch dedupe.

When the version read fails in any way (any non-200 including 404, network error, the 2 s timeout, a malformed body) it returns `undefined`, and the request renders with uncached reads: the failure costs load, never correctness. The module keeps one flag, `versionAvailable`; on each change from available to unavailable it logs exactly one `console.warn(catalogVersionUnavailableWarning)`, the text `catalog version unavailable; serving uncached`, with no URL, key, id or error detail. A success sets the flag again, so the next failure logs again. This is the first log line in frontend source; see [code architecture](../../code-architecture.md#ticket-20-catalog-data-cache).

## Verification

[`catalogVersion.test.ts`](../../tests/catalogVersion.test.ts.md) covers the key, the shared read per request, uncached fallback without `cv` on a failed, 404 or timed-out version read, the WARN on the first failure after start, and the WARN transitions, each test on a fresh module instance.
