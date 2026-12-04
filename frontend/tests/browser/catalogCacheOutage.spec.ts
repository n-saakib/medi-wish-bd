import type { Page } from '@playwright/test';
import {
  ApiActor, catalogBody, expect, getProduct, test, token, updateProduct, type Category, type Product,
} from './catalogSupport';
import {
  apiLogEntriesSince, apiLogMark, catalogVersion, expectInternalError, expectNoCatalogLeak, expectSiteLog, loadCount,
  settleSite, startCachedSite, startCatalogAdapter, versionNumber, type CachedSite, type CatalogAdapter, type CatalogAdapterMode,
} from './catalogCacheSupport';
import { copyPattern, openStorefront, seedCategory, storefront, storefrontCopy } from './storefrontSupport';
import { checkedTarget, psql } from './testApi';

/**
 * Ticket 20 T6 failure and recovery cases (E2E-20-16…18, 28…30), in file order, on the cached site (port 3118) behind the
 * counting adapter: a failing or slow version read serves current data uncached, a whole-API outage is never answered
 * from the cache, a site restart starts empty, a failed bump rolls the edit back, and a malformed 200 is never pinned.
 */
const t6 = (cross: string[] = []) => ({ tag: ['@t20', '@t20-T6', '@t20-ui', '@regression', ...cross] });

// In file order on the run's single worker, but not 'serial': one red case must not skip the rest (a failure
// restarts the worker, and `beforeAll` starts a fresh adapter and site).
test.describe.configure({ mode: 'default' });

let adapter: CatalogAdapter;
let site: CachedSite;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  adapter = await startCatalogAdapter();
  site = await startCachedSite(adapter.origin);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  try { await site?.stop(); } finally { await adapter?.close(); }
});

/** Schema whose `catalog_version` UPDATE grant E2E-20-28 revoked and has not yet restored. */
let revokedSchema: string | undefined;

/** Restores the UPDATE grant on `catalog_version`, if the table exists; clears the pending flag only on success. */
function restoreVersionGrant(schema: string): void {
  if (psql(`SELECT to_regclass('${schema}.catalog_version') IS NOT NULL;`) === 't') {
    psql(`GRANT UPDATE ON ${schema}.catalog_version TO ${schema};`);
  }
  revokedSchema = undefined;
}

// A safety net: E2E-20-28 restores the grant in its own `finally`, but if that GRANT fails, later tests (and the
// next worker) must not inherit a read-only version table.
test.afterEach(() => {
  if (revokedSchema !== undefined) restoreVersionGrant(revokedSchema);
});

function open(page: Page, path: string, status = 200) {
  return openStorefront(page, `${site.origin}${path}`, status);
}

async function warm(page: Page, path: string): Promise<void> {
  await open(page, path);
  await settleSite(page, adapter);
}

/** Product reads for one more load of `path` (settled). */
function productReads(page: Page, path: string): Promise<number> {
  return loadCount(page, () => open(page, path), adapter, 'product');
}

async function seeded(admin: ApiActor): Promise<{ c: Category; p: Product }> {
  const { category, products: [p] } = await seedCategory(admin, 1, { prefix: `Outage ${token()}` });
  return { c: category, p };
}

for (const mode of ['version-500', 'version-malformed', 'version-down'] as const satisfies readonly CatalogAdapterMode[]) {
  test(`E2E-20-16 ${mode}: when the version read fails, pages show current data uncached, then caching resumes`, t6(),
    async ({ actors, page }) => {
      const admin = await actors('admin');
      adapter.mode('pass');
      const { c, p } = await seeded(admin);
      const details = `/products/${p.id}`;
      const view = storefront(page);
      await warm(page, details);
      const apiMark = apiLogMark();
      const siteMark = site.outputMark();
      const oldName = p.name;
      const newName = `Outage renamed ${token()}`;
      try {
        adapter.mode(mode);
        await updateProduct(admin, p, { name: newName });
        for (let index = 0; index < 2; index += 1) {
          expect(await productReads(page, details), `${mode} reload ${index + 1} reads the Product again`).toBe(1);
          await expect(view.heading).toHaveText(newName);
          await expect(view.errorTitle).toHaveCount(0);
        }
        await warm(page, '/');
        await expect(view.errorTitle).toHaveCount(0);
        await warm(page, `/categories/${c.id}`);
        await expect(view.card(newName)).toHaveCount(1);
      } finally {
        adapter.mode('pass');
      }
      expect(await productReads(page, details), 'the first reload after recovery reads once').toBe(1);
      expect(await productReads(page, details), 'caching resumes').toBe(0);
      expectNoCatalogLeak(apiLogEntriesSince(apiMark), { ids: [p.id, c.id], names: [oldName, newName, c.name] }, 'API log');
      expectSiteLog(site.outputSince(siteMark), 1, mode);
    });
}

test('E2E-20-17 when the whole API is down, no cached catalog page is served as if current', t6(),
  async ({ actors, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { p } = await seeded(admin);
    const view = storefront(page);
    await warm(page, `/products/${p.id}`);
    try {
      adapter.mode('down');
      const response = await page.reload();
      expect(response?.status() ?? 0, 'an outage is a server error').toBeGreaterThanOrEqual(500);
      await expect(view.errorTitle).toBeVisible();
      await expect(view.tryAgain).toBeVisible();
      await expect(view.main.getByText(copyPattern(storefrontCopy.errorText))).toBeVisible();
      await expect(view.main).not.toContainText(p.name);
    } finally {
      adapter.mode('pass');
    }
    await open(page, `/products/${p.id}`);
    await expect(view.heading).toHaveText(p.name);
  });

test('E2E-20-18 a site restart neither loses correctness nor serves an older key', t6(), async ({ actors, page }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  adapter.mode('pass');
  const { p } = await seeded(admin);
  const details = `/products/${p.id}`;
  await warm(page, details);

  await site.stop();
  site = await startCachedSite(adapter.origin);
  expect(await productReads(page, details), 'a restarted site starts with an empty cache').toBe(1);
  expect(await productReads(page, details), 'then reuses the refilled entry').toBe(0);

  await site.stop();
  const newName = `Restarted ${token()}`;
  await updateProduct(admin, p, { name: newName });
  site = await startCachedSite(adapter.origin);
  expect(await productReads(page, details), 'the edit made while the site was down is read once').toBe(1);
  await expect(storefront(page).heading).toHaveText(newName);
  expect(await productReads(page, details), 'then reused').toBe(0);
});

test('E2E-20-28 when the version bump fails, the staff edit is rolled back and a retry succeeds', t6(['@cross-14-20']),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { p } = await seeded(admin);
    const details = `/products/${p.id}`;
    await warm(page, details);
    const before = await catalogVersion(api);
    const schema = checkedTarget('E2E-20-28');
    const newName = `Bump failed ${token()}`;
    revokedSchema = schema;
    psql(`REVOKE UPDATE ON ${schema}.catalog_version FROM ${schema};`);
    let failure: unknown;
    try {
      await expectInternalError(await admin.put(`/api/staff/products/${p.id}`, catalogBody(p, { name: newName })));
      const unchanged = await getProduct(admin, p.id);
      expect([unchanged.name, unchanged.version], 'the edit was rolled back').toEqual([p.name, p.version]);
      expect((await catalogVersion(api)).version, 'the version did not move').toBe(before.version);
      await open(page, details);
      await expect(storefront(page).heading).toHaveText(p.name);
    } catch (reason) {
      failure = reason;
    }
    // Restore the grant, but report the test's own failure first; a GRANT failure surfaces only when the test passed
    // (and `afterEach` retries it either way).
    try {
      restoreVersionGrant(schema);
    } catch (reason) {
      failure ??= reason;
    }
    if (failure !== undefined) throw failure;
    await updateProduct(admin, p, { name: newName });
    expect(versionNumber(await catalogVersion(api)), 'the retry bumps once').toBe(versionNumber(before) + 1n);
    await open(page, details);
    await expect(storefront(page).heading).toHaveText(newName);
  });

test('E2E-20-29 a malformed 200 for a cached read is never shown or pinned', t6(), async ({ actors, page }, testInfo) => {
  const admin = await actors('admin');
  adapter.mode('pass');
  const { p } = await seeded(admin);
  const details = `/products/${p.id}`;
  const view = storefront(page);
  await warm(page, details);
  expect(await productReads(page, details), 'a reload without an edit reads nothing (a cached entry exists)').toBe(0);
  const newName = `Malformed ${token()}`;
  await updateProduct(admin, p, { name: newName });
  try {
    adapter.mode('product-malformed');
    const before = adapter.reads('product');
    const response = await page.reload();
    expect(response?.status() ?? 0, 'an unreadable Product is a server error').toBeGreaterThanOrEqual(500);
    await expect(view.errorTitle).toBeVisible();
    await expect(view.main).not.toContainText(/not json|digest/);
    await settleSite(page, adapter);
    // Pinned after implementation (T6, 2026-12-04; 3 on Chrome and Edge). Metadata and page each load the Product (the
    // red run, without caching, read it twice). The first cached read misses and reads upstream (1); the other gets the
    // stored bad 200 from the cache (0); each then retries once with no-store (2). Without the E8 retry this would be 1.
    // The recovery step below (exactly one read) proves the stored bad body is not used.
    const reads = adapter.reads('product') - before;
    await testInfo.attach('e2e-20-29-malformed-reads.json', {
      body: JSON.stringify({ productReads: reads }), contentType: 'application/json',
    });
    expect(reads, 'one upstream miss plus one uncached retry for metadata and for the page').toBe(3);
  } finally {
    adapter.mode('pass');
  }
  expect(await productReads(page, details), 'the stored bad body is rejected and re-read').toBe(1);
  await expect(view.heading).toHaveText(newName);
  await expect(view.errorTitle).toHaveCount(0);
});

test('E2E-20-30 a slow version read times out: pages render current data uncached within a bound, then caching resumes',
  t6(), async ({ actors, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { p } = await seeded(admin);
    const details = `/products/${p.id}`;
    const view = storefront(page);
    await warm(page, details);
    const siteMark = site.outputMark();
    const newName = `Slow version ${token()}`;
    try {
      // 2.8 s: past the site's 2 s version timeout, but short enough that a timeout of 3 s or more would let the
      // version read succeed, key the Product, and fail the "reads the Product again" step below.
      adapter.versionDelay(2_800);
      adapter.mode('version-slow');
      await updateProduct(admin, p, { name: newName });
      for (let index = 0; index < 2; index += 1) {
        const reads = await loadCount(page, async () => {
          const started = Date.now();
          await open(page, details);
          await expect(view.heading).toHaveText(newName, { timeout: 8_000 });
          expect(Date.now() - started, 'the version read cannot stall the page').toBeLessThan(8_000);
          await expect(view.errorTitle).toHaveCount(0);
        }, adapter, 'product');
        expect(reads, `slow reload ${index + 1} reads the Product again`).toBe(1);
      }
      expectSiteLog(site.outputSince(siteMark), 1, 'version-slow');
    } finally {
      adapter.mode('pass');
      adapter.versionDelay(5_000);
    }
    expect(await productReads(page, details), 'the first reload after recovery reads once').toBe(1);
    expect(await productReads(page, details), 'caching resumes').toBe(0);
  });
