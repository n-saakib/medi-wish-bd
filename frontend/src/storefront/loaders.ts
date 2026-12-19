import 'server-only';
import { cache } from 'react';
import { connection } from 'next/server';
import { createStorefrontClient } from '../lib/storefront';
import { loadCatalogKey } from './catalogVersion';

/** A storefront client keyed by this request's catalog version; without a version its reads are uncached. */
async function catalogClient() {
  await connection();
  return createStorefrontClient({ cacheKey: await loadCatalogKey() });
}

export const loadCategories = cache(async () => (await catalogClient()).categories());

export const loadCategoryPage = cache(async (id: string, apiPage: number) => (await catalogClient()).categoryPage(id, apiPage));

export const loadProduct = cache(async (id: string) => (await catalogClient()).product(id));

export async function categoriesOrNull() {
  try {
    return await loadCategories();
  } catch {
    return null;
  }
}

/** The homepage offers, or null when the read fails; not request-deduplicated because the homepage is its only consumer. */
export async function discountedProductsOrNull() {
  try {
    return await (await catalogClient()).discountedProducts();
  } catch {
    return null;
  }
}

/** The homepage Most Sold ranking, or null when the read fails; like the offers, the homepage is its only consumer. */
export async function mostSoldProductsOrNull() {
  try {
    return await (await catalogClient()).mostSoldProducts();
  } catch {
    return null;
  }
}
