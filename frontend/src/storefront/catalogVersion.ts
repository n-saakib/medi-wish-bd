import 'server-only';
import { cache } from 'react';
import { createStorefrontClient } from '../lib/storefront';

/** The one log line the site's own code writes; it carries no URL, key or id. */
export const catalogVersionUnavailableWarning = 'catalog version unavailable; serving uncached';

let versionAvailable = true;

/**
 * The catalog key for this document request, or undefined when the version read fails in any way (non-200, network,
 * 2 s timeout, malformed body); the request then reads the catalog uncached. React `cache()` makes it one version read
 * per server request, shared by `generateMetadata`, layout, page and not-found. A WARN is logged once each time the
 * version goes from available to unavailable, not on every failing request.
 */
export const loadCatalogKey = cache(async (): Promise<string | undefined> => {
  try {
    const key = await createStorefrontClient().catalogVersion();
    versionAvailable = true;
    return key;
  } catch {
    if (versionAvailable) {
      versionAvailable = false;
      console.warn(catalogVersionUnavailableWarning);
    }
    return undefined;
  }
});
