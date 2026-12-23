import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Browser, BrowserContext, Page, TestInfo } from '@playwright/test';
import { AddressApi, syntheticAddress } from './addressSupport';
import {
  ApiActor, activeProduct, createCategory, expect, expectJson, getProduct, medicineDraft, priceProduct, test, token,
  updateCategory, updateProduct, type Category, type Product,
} from './catalogSupport';
import {
  apiLogEntriesSince, apiLogMark, bumpCatalogVersion, catalogVersion, expectCredentialsStopAtSite, expectNoCatalogLeak,
  expectPrivate, expectSignedIn, expectSiteLog, fetchCacheFilesSince, loadCount, loadCounts, parseCv, probeSiteCredentials,
  settleSite, siteContext, startCachedSite, startCatalogAdapter, versionNumber, type CachedSite, type CatalogAdapter,
} from './catalogCacheSupport';
import { applyImport, expectReport, freshRow } from './catalogImportSupport';
import { csv } from './catalogImportFixtures';
import { dateOffset, dhakaToday, discountApi, discountDraft, publicPrice } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { pngFixture } from './imageFixtures';
import { publicImage, uploadImage, type ImageView } from './productImageSupport';
import { ProfileApi, syntheticFullName } from './profileSupport';
import { openSearch, searchApi, searchUi, typeQuery } from './searchSupport';
import {
  badgeText, copyPattern, expectPublicNotFound, firstCategories, openStorefront, publicCatalog, seedCategory, storefront,
  storefrontCopy, taka,
} from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff } from './support';
import { apiUrl, grantRole } from './testApi';

/**
 * Cached catalog views (Ticket 20). A second `next start` from the run's build on port 3118 reads the API through a
 * counting adapter, so a case can count the site's catalog reads: after warming, a reload without an edit reads
 * nothing (+0) and the first reload after an edit reads exactly once (+1). Next's data cache is only real in the built
 * server, so everything here runs once, on Chrome.
 */
const t20 = (...tags: string[]) => ({ tag: ['@chrome-only', '@t20', ...tags] });
const pages = (...cross: string[]) => t20('@t20-T5', '@t20-ui', ...cross);
const failures = (...cross: string[]) => t20('@t20-T6', '@t20-ui', '@regression', ...cross);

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

test.afterAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  try {
    const http = await playwright.request.newContext({ baseURL: apiUrl });
    try {
      await resetOffers(await ApiActor.open(http, 'admin'));
    } finally {
      await http.dispose();
    }
  } finally {
    try { await site?.stop(); } finally { await adapter?.close(); }
  }
});

/** Opens `path` on the cached site and asserts the document status. */
function open(page: Page, path: string, status = 200) {
  return openStorefront(page, `${site.origin}${path}`, status);
}

/** Opens `path`, then waits for the site to stop reading. */
async function warm(page: Page, path: string, status = 200): Promise<void> {
  await open(page, path, status);
  await settleSite(page, adapter);
}

/** Reads per kind for opening every path in turn (each settled). */
function visitCounts<K extends Parameters<CatalogAdapter['reads']>[0]>(page: Page, paths: string[], kinds: readonly K[]) {
  return loadCounts(page, async () => {
    for (const path of paths) await warm(page, path);
  }, adapter, kinds);
}

/** Product reads for one more load of `path` (settled). */
function productReads(page: Page, path: string): Promise<number> {
  return loadCount(page, () => open(page, path), adapter, 'product');
}

/** One Category with one active, priced Medicine. */
async function seeded(admin: ApiActor, sellingPrice = '120.00', prefix?: string): Promise<{ c: Category; p: Product }> {
  const { category, products: [p] } = await seedCategory(admin, 1, { sellingPrice, prefix });
  return { c: category, p };
}

test('E2E-20-07 repeat views reuse cached catalog reads and read the version once per document request',
  pages('@cross-17-20', '@cross-18-20'), async ({ actors, api, browser }, testInfo) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { category: c, products: [p1] } = await seedCategory(admin, 2);
    await discountApi(admin).create(discountDraft('PRODUCT', p1.id));
    // Exact counts are per document request: JavaScript is off, so no link prefetch adds requests. The guest browser
    // sends a synthetic cookie and Authorization to the site, so "no credentials reach the API" is checked against
    // credentials the site really received.
    const context = await browser.newContext({ baseURL: site.origin, javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      const probe = await probeSiteCredentials(context, site);
      await repeatViews(page, c, p1, api, probe);
    } finally {
      await context.close();
    }
    await attachPrefetchReads(browser, p1, testInfo);
  });

/** Steps of E2E-20-07 on one guest page whose context carries the credential probe. */
async function repeatViews(page: Page, c: Category, p1: Product, api: APIRequestContext,
                           probe: Awaited<ReturnType<typeof probeSiteCredentials>>): Promise<void> {
  adapter.reset();
  await open(page, `/products/${p1.id}`);
  await expect(storefront(page).price).toHaveCount(1);
  await settleSite(page, adapter);
  expect(adapter.reads('version'), 'layout, metadata and page share one version read (document request)').toBe(1);
  expect(adapter.reads('product')).toBe(1);
  expect(adapter.reads('categories')).toBe(1);
  const { generation } = await catalogVersion(api);
  for (const request of adapter.seen().filter((entry) => entry.kind === 'product' || entry.kind === 'categories')) {
    expect(request.cv?.generation, `${request.kind} carries the key`).toBe(generation);
  }

  for (let index = 0; index < 2; index += 1) {
    await page.reload();
    await settleSite(page, adapter);
  }
  expect(adapter.reads('product'), 'reloads reuse the Product').toBe(1);
  expect(adapter.reads('categories'), 'reloads reuse the categories').toBe(1);
  expect(adapter.reads('version'), 'one version read per document request').toBe(3);

  for (const path of ['/', '/categories', `/categories/${c.id}`]) {
    for (let index = 0; index < 2; index += 1) await warm(page, path);
  }
  expect(adapter.reads('categories')).toBe(1);
  expect(adapter.reads('offers')).toBe(1);
  expect(adapter.reads('mostSold'), 'the Most Sold read is cached like the offers').toBe(1);
  expect(adapter.reads('categoryPage')).toBe(1);
  await expectCredentialsStopAtSite(probe, adapter, 'repeat views');
}

/**
 * Observation only: one JavaScript-on load of the Product page after the counted steps; link prefetches of dynamic
 * routes with `generateMetadata` add one version read (and one cached data read) per prefetched link. Not asserted.
 */
async function attachPrefetchReads(browser: Browser, p1: Product, testInfo: TestInfo): Promise<void> {
  const context = await siteContext(browser, site);
  try {
    const page = await context.newPage();
    const reads = await loadCounts(page, () => open(page, `/products/${p1.id}`), adapter,
      ['version', 'product', 'categories', 'categoryPage'] as const);
    await testInfo.attach('e2e-20-07-javascript-on-reads.json', {
      body: JSON.stringify(reads, null, 2), contentType: 'application/json',
    });
  } finally {
    await context.close();
  }
}

test('E2E-20-08 E2E-20-13 E2E-20-25 a Product edit and a replaced image show on the next load to a guest and a '
  + 'signed-in Customer',
  t20('@t20-T5', '@t20-T7', '@t20-ui', '@smoke', '@smoke-20', '@cross-14-20', '@cross-15-20', '@cross-17-20',
    '@cross-19-20'), async ({ actors, api, browser, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const fixture = await seeded(admin);
    let p = fixture.p;
    const details = `/products/${p.id}`;
    const category = `/categories/${fixture.c.id}`;

    const context = await siteContext(browser, site);
    try {
      const customerPage = await context.newPage();
      const customer = await registerThroughApi(customerPage.request);

      await test.step('an edit reaches both viewers with one fresh read', async () => {
        for (const path of [details, category]) await warm(page, path);
        await signIn(customerPage, customer.username, customer.password);
        await expectSignedIn(customerPage, customer.username);
        for (const path of [details, category]) await warm(customerPage, path);
        await expectSignedIn(customerPage, customer.username);

        expect(await visitCounts(page, [details, category], ['product', 'categoryPage']),
          'a reload without an edit reads nothing').toEqual({ product: 0, categoryPage: 0 });

        const newName = `Fresh ${token()}`;
        const versionBefore = await catalogVersion(api);
        // The smoke target covers edit → next load shows it, not fixture setup.
        const started = Date.now();
        p = await updateProduct(admin, p, { name: newName });
        await open(page, details);
        await expect(storefront(page).heading).toHaveText(newName);
        expect(Date.now() - started, 'smoke target: edit to visible').toBeLessThan(20_000);
        const versionAfter = await catalogVersion(api);
        expect(versionAfter.generation).toBe(versionBefore.generation);
        expect(versionNumber(versionAfter) - versionNumber(versionBefore), 'one edit bumps once').toBe(1n);
        await settleSite(page, adapter);

        p = await priceProduct(admin, p, '99.00', '120.00');
        const before = adapter.reads('product');
        for (const viewer of [page, customerPage]) {
          await warm(viewer, details);
          await expect(storefront(viewer).heading).toHaveText(newName);
          await expect(storefront(viewer).price).toHaveText([taka('99.00')]);
          await warm(viewer, category);
          await expect(storefront(viewer).card(newName).locator('.price')).toHaveText(taka('99.00'));
        }
        await expectSignedIn(customerPage, customer.username);
        expect(adapter.reads('product') - before, 'one miss for the new key, shared by both viewers').toBe(1);

        const found = (await searchApi(api).search({ q: newName })).items.find((item) => item.id === p.id);
        expect(found?.price.price).toBe('99.00');
        await openSearch(page);
        await typeQuery(page, newName);
        await expect(searchUi(page).option(newName)).toHaveCount(1);
        expect((await publicPrice(api, p.id)).price).toBe('99.00');
      });

      await test.step('a replaced image shows its new id at once; the image route keeps its 60 s bound', async () => {
        const i1 = await expectJson<ImageView>(await uploadImage(api, admin, p.id, pngFixture(32, 24, 30)), 201);
        // The server document carries the image URL (src and preload); the browser's optimized load is not judged here.
        const first = await (await open(page, details)).text();
        await settleSite(page, adapter);
        expect(first.includes(i1.id), 'the first image is shown').toBe(true);
        expect(await productReads(page, details), 'a reload without an edit reads nothing').toBe(0);

        const i2 = await expectJson<ImageView>(
          await uploadImage(api, admin, p.id, pngFixture(32, 24, 31), { replaces: i1.id }), 201);
        let after = '';
        expect(await loadCount(page, async () => { after = await (await open(page, details)).text(); }, adapter, 'product'),
          'the replacement is read once').toBe(1);
        expect(after.includes(i1.id), 'the replaced image is gone').toBe(false);
        expect(after.includes(i2.id), 'the new image is shown').toBe(true);
        const signedIn = await (await customerOpens(customerPage, customer.username, details)).text();
        expect([signedIn.includes(i1.id), signedIn.includes(i2.id)], 'the Customer gets the new image').toEqual([false, true]);
        expect((await api.get(publicImage(i2.url))).headers()['cache-control']).toBe('public, max-age=60');
      });
    } finally {
      await context.close();
    }
  });

test('E2E-20-09 a deactivated Product disappears and a reactivated one returns on the next load, for a guest and a '
  + 'signed-in Customer',
  t20('@t20-T5', '@t20-ui', '@cross-14-20', '@cross-18-20', '@cross-19-20'), async ({ actors, api, browser, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    await resetOffers(admin);
    const fixture = await seeded(admin);
    let p = fixture.p;
    const details = `/products/${p.id}`;
    const category = `/categories/${fixture.c.id}`;

    const context = await siteContext(browser, site);
    try {
      const customerPage = await context.newPage();
      const customer = await registerThroughApi(customerPage.request);
      await open(customerPage, details);
      await signIn(customerPage, customer.username, customer.password);
      await expectSignedIn(customerPage, customer.username);

      await discountApi(admin).create(discountDraft('PRODUCT', p.id));
      const paths = ['/', category, details];
      for (const path of paths) await warm(page, path);
      expect(await visitCounts(page, paths, ['offers', 'categoryPage', 'product']), 'a reload without an edit reads nothing')
        .toEqual({ offers: 0, categoryPage: 0, product: 0 });

      p = await updateProduct(admin, p, { active: false });
      await warm(page, details, 404);
      await expect(storefront(page).notFoundTitle).toBeVisible();
      await warm(page, category);
      await expect(storefront(page).card(p.name)).toHaveCount(0);
      await warm(page, '/');
      await expect(homeOffers(page).card(p.name)).toHaveCount(0);
      await customerOpens(customerPage, customer.username, details, 404);
      await expect(storefront(customerPage).notFoundTitle).toBeVisible();
      expect(await searchApi(api).ids({ q: p.name })).not.toContain(p.id);
      await expectPublicNotFound(await api.get(`/api/products/${p.id}/price`));

      p = await updateProduct(admin, p, { active: true });
      await warm(page, details);
      await expect(storefront(page).heading).toHaveText(p.name);
      await warm(page, category);
      await expect(storefront(page).card(p.name)).toHaveCount(1);
      await warm(page, '/');
      await expect(homeOffers(page).card(p.name)).toHaveCount(1);
      await customerOpens(customerPage, customer.username, details);
      await expect(storefront(customerPage).heading).toHaveText(p.name);
    } finally {
      await context.close();
    }
  });

/** Opens `path` as the Customer. Every load ends signed in, so the next navigation cannot abort a session refresh. */
async function customerOpens(page: Page, username: string, path: string, status = 200) {
  const response = await open(page, path, status);
  await expectSignedIn(page, username);
  return response;
}

/**
 * Asserts the category bar shows exactly the first `navCategoryCount` active Categories the API lists now, then All
 * categories, and returns whether `c` is among them. The bar is checked against the live list rather than assuming `c`
 * sorts into it: Categories from other cases and repeats share the schema, so `c` may not fit.
 */
async function expectCurrentBar(page: Page, api: APIRequestContext, c: Category, label: string): Promise<boolean> {
  const bar = firstCategories(await publicCatalog(api).categories());
  await expect(storefront(page).categoryNavLinks, `${label}: the bar is the API's current first Categories`)
    .toHaveText([...bar.map(({ name }) => name), storefrontCopy.allCategories]);
  const inBar = bar.some(({ id }) => id === c.id);
  if (!inBar && c.active) {
    test.info().annotations.push({ type: 'nav', description: `${label}: the Category is outside the bar` });
  }
  return inBar;
}

/** Deactivates each Category the case created (latest copy by id), so later cases and repetitions do not see them. */
async function deactivateCategories(admin: ApiActor, categories: Map<string, Category>): Promise<void> {
  for (const category of categories.values()) {
    if (category.active) await updateCategory(admin, category, { active: false });
  }
}

test('E2E-20-10 a Category rename, deactivation and reactivation reach the nav, the list and the category page',
  pages('@cross-16-20', '@cross-17-20'), async ({ actors, api, page }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    adapter.mode('pass');
    const created = new Map<string, Category>();
    let c = await createCategory(admin, `0 0 Cache ${token()}`);
    created.set(c.id, c);
    try {
      const p = await activeProduct(admin, medicineDraft(c.id), '100.00');
      await discountApi(admin).create(discountDraft('CATEGORY', c.id));
      const view = storefront(page);
      const paths = ['/', '/categories', `/categories/${c.id}`, `/products/${p.id}`];
      for (const path of paths) await warm(page, path);
      // Fails if the site cannot read the version answer, when every load would read the API.
      expect(await visitCounts(page, paths, ['categories', 'categoryPage', 'product']),
        'a reload without an edit reads nothing').toEqual({ categories: 0, categoryPage: 0, product: 0 });

      await test.step('rename', async () => {
        c = await updateCategory(admin, c, { name: `0 0 Renamed ${token()}` });
        created.set(c.id, c);
        await warm(page, '/');
        // Unconditional on the list; in the bar too whenever the API's first Categories include `c`.
        await expectCurrentBar(page, api, c, 'renamed');
        await warm(page, '/categories');
        await expect(view.tiles.filter({ hasText: c.name })).toHaveCount(1);
      });

      await test.step('deactivation', async () => {
        c = await updateCategory(admin, c, { active: false });
        created.set(c.id, c);
        await warm(page, `/categories/${c.id}`, 404);
        await expect(view.notFoundTitle).toBeVisible();
        await warm(page, '/categories');
        await expect(view.tiles.filter({ hasText: c.name })).toHaveCount(0);
        expect(await expectCurrentBar(page, api, c, 'deactivated'), 'a deactivated Category is not in the bar').toBe(false);
        await warm(page, `/products/${p.id}`);
        await expect(view.badge).toHaveText(['10% OFF']);
        await expect(view.breadcrumbLinks).toHaveText([storefrontCopy.home]);
      });

      await test.step('reactivation', async () => {
        c = await updateCategory(admin, c, { active: true });
        created.set(c.id, c);
        await warm(page, '/');
        await expectCurrentBar(page, api, c, 'reactivated');
        await warm(page, '/categories');
        await expect(view.tiles.filter({ hasText: c.name })).toHaveCount(1);
        await warm(page, `/categories/${c.id}`);
        await expect(view.card(p.name)).toHaveCount(1);
        await warm(page, `/products/${p.id}`);
        await expect(view.breadcrumbLinks).toHaveText([storefrontCopy.home, c.name]);
      });
    } finally {
      await deactivateCategories(admin, created);
    }
  });

test('E2E-20-11 E2E-20-12 E2E-20-14 Discount changes, a Product moved by an import and a new business date update '
  + 'prices and offers on the next load',
  pages('@cross-16-20', '@cross-18-20', '@cross-19-20', '@cross-21-20'), async ({ actors, api, browser, page }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    adapter.mode('pass');
    const view = storefront(page);

    await test.step('Discount create, change and end update badges, prices and offers', async () => {
      await resetOffers(admin);
      const { c, p } = await seeded(admin, '200.00');
      const offers = homeOffers(page);
      const paths = ['/', `/products/${p.id}`, `/categories/${c.id}`];
      for (const path of paths) await warm(page, path);
      expect(await visitCounts(page, paths, ['offers', 'product', 'categoryPage']), 'a reload without an edit reads nothing')
        .toEqual({ offers: 0, product: 0, categoryPage: 0 });

      /** Every surface shows `price`; the details page also the badge and the struck selling price when discounted. */
      const expectEverywhere = async (price: string, badge: string | null) => {
        await warm(page, `/products/${p.id}`);
        await expect(view.price).toHaveText([taka(price)]);
        if (badge === null) {
          await expect(view.badge).toHaveCount(0);
        } else {
          await expect(view.badge).toHaveText([badge]);
          await expect(view.wasPrice).toContainText(taka('200.00'));
        }
        await warm(page, `/categories/${c.id}`);
        await expect(view.card(p.name).locator('.price')).toHaveText(taka(price));
        await warm(page, '/');
        if (badge === null) await expect(offers.section).toHaveCount(0);
        else await expect(offers.card(p.name).locator('.price')).toHaveText(taka(price));
      };

      let d = await discountApi(admin).create(discountDraft('PRODUCT', p.id, { kind: 'PERCENTAGE', value: '10' }));
      await expectEverywhere('180.00', '10% OFF');
      expect((await searchApi(api).search({ q: p.name })).items.find((item) => item.id === p.id)?.price.price).toBe('180.00');
      d = await discountApi(admin).update(d, { value: '25' });
      await expectEverywhere('150.00', '25% OFF');
      await discountApi(admin).end(d);
      await expectEverywhere('200.00', null);
      await discountApi(admin).create(discountDraft('CATEGORY', c.id, { kind: 'FLAT', value: '20.00' }));
      await expectEverywhere('180.00', badgeText({ targetType: 'CATEGORY', kind: 'FLAT', value: '20.00' }));
    });

    let details = '';
    await test.step('an import or a staff edit that moves a Product changes which Category Discount applies', async () => {
      const c1 = await createCategory(admin);
      const c2 = await createCategory(admin);
      await discountApi(admin).create(discountDraft('CATEGORY', c1.id, { value: '10' }));
      await discountApi(admin).create(discountDraft('CATEGORY', c2.id, { value: '30' }));
      const p = await activeProduct(admin, medicineDraft(c1.id), '100.00');
      details = `/products/${p.id}`;
      await warm(page, details);
      await expect(view.price).toHaveText([taka('90.00')]);
      expect(await productReads(page, details), 'a reload without an edit reads nothing').toBe(0);

      const imported = await freshRow(admin, p.id, { category: c2.name });
      await expectReport(await applyImport(api, admin, randomUUID(), 'move.csv', csv([imported])), { applied: true, updated: 1 });
      expect(await productReads(page, details), 'the import is read once').toBe(1);
      await expect(view.price).toHaveText([taka('70.00')]);
      await expect(view.badge).toHaveText(['30% OFF']);
      await warm(page, `/categories/${c2.id}`);
      await expect(view.card(p.name)).toHaveCount(1);
      await warm(page, `/categories/${c1.id}`);
      await expect(view.card(p.name)).toHaveCount(0);

      const moved = await getProduct(admin, p.id);
      await updateProduct(admin, moved, { categoryId: c1.id });
      expect(await productReads(page, details), 'the staff edit is read once').toBe(1);
      await expect(view.price).toHaveText([taka('90.00')]);
      await expect(view.badge).toHaveText(['10% OFF']);
      await warm(page, `/categories/${c1.id}`);
      await expect(view.card(p.name)).toHaveCount(1);
      await warm(page, `/categories/${c2.id}`);
      await expect(view.card(p.name)).toHaveCount(0);
    });

    // Last, in its own context: no other step may read the prices of tomorrow.
    await test.step('a new business date from the API forces fresh reads without any write',
      () => expectNewBusinessDate(browser, details));
  });

/**
 * JavaScript is off because, with it on, the Offers cards on `/` prefetch every offered Product (shared database), and
 * under a new date each prefetch is a miss that would be counted as a Product read.
 */
async function expectNewBusinessDate(browser: Browser, details: string): Promise<void> {
  const context = await browser.newContext({ baseURL: site.origin, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    const paths = ['/', details];
    for (const path of paths) await warm(page, path);
    adapter.reset();
    for (const path of paths) await warm(page, path);
    expect(adapter.reads('product'), 'a reload without a new date reuses the Product').toBe(0);
    expect(adapter.reads('offers'), 'a reload without a new date reuses the offers').toBe(0);

    adapter.mode('date-shift');
    for (const path of paths) await warm(page, path);
    expect(adapter.reads('product')).toBe(1);
    expect(adapter.reads('offers')).toBe(1);
    const tomorrow = dateOffset(dhakaToday(), 1);
    for (const request of adapter.seen().filter((entry) => entry.kind === 'product' || entry.kind === 'offers')) {
      expect(request.cv?.businessDate, `${request.kind} is keyed by the API's date`).toBe(tomorrow);
    }
    for (const path of paths) await warm(page, path);
    expect(adapter.reads('product'), 'the new date is cached once').toBe(1);
    expect(adapter.reads('offers'), 'the new date is cached once').toBe(1);
  } finally {
    adapter.mode('pass');
    await context.close();
  }
}

test('E2E-20-15 client-side navigation after an edit shows the new data', pages('@cross-17-20'),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const c = await createCategory(admin, `0 0 Nav ${token()}`);
    try {
      let p = await activeProduct(admin, medicineDraft(c.id), '100.00');
      const view = storefront(page);
      await warm(page, `/products/${p.id}`);
      await warm(page, `/categories/${c.id}`);

      const clicked = async (link: ReturnType<Page['getByRole']>, path: string) => {
        await link.click();
        await expect(page).toHaveURL(`${site.origin}${path}`);
      };
      expect(await loadCounts(page, async () => {
        await clicked(view.cardLink(p.name), `/products/${p.id}`);
        await expect(view.heading).toHaveText(p.name);
        await settleSite(page, adapter);
        await clicked(view.breadcrumb.getByRole('link', { name: c.name, exact: true }), `/categories/${c.id}`);
      }, adapter, ['product', 'categoryPage']), 'link navigation without an edit reads nothing')
        .toEqual({ product: 0, categoryPage: 0 });

      const newName = `Navigated ${token()}`;
      p = await updateProduct(admin, p, { name: newName });
      // Only this Product's reads: the Offers cards on `/` prefetch every offered Product in the shared database, and
      // after the edit each prefetch is a miss under the new version.
      const edited = `/api/products/${p.id}`;
      const editedReads = () => adapter.seen().filter((request) => request.path === edited).length;
      const before = editedReads();
      await clicked(page.getByRole('banner').getByRole('link', { name: storefrontCopy.siteTitle, exact: true }), '/');
      await settleSite(page, adapter);
      // Back to the Category by links only: through the bar when `c` is among the API's first Categories (other cases
      // and repetitions may push it out), otherwise through All categories and its tile.
      const inBar = firstCategories(await publicCatalog(api).categories()).some(({ id }) => id === c.id);
      if (inBar) {
        await clicked(view.categoryNav.getByRole('link', { name: c.name, exact: true }), `/categories/${c.id}`);
      } else {
        test.info().annotations.push({ type: 'nav', description: 'the Category is outside the bar; via All categories' });
        await clicked(view.allCategoriesLink, '/categories');
        await settleSite(page, adapter);
        await clicked(view.tiles.filter({ hasText: c.name }), `/categories/${c.id}`);
      }
      await settleSite(page, adapter);
      await clicked(view.cardLink(newName), `/products/${p.id}`);
      await expect(view.heading).toHaveText(newName);
      await settleSite(page, adapter);
      expect(editedReads() - before, 'the edited Product is read once').toBe(1);
    } finally {
      await updateCategory(admin, c, { active: false });
    }
  });

type CredentialProbe = Awaited<ReturnType<typeof probeSiteCredentials>>;

/**
 * Customer A (full name, mobile, one address) and Admin B each sign in on the cached site and open the store pages and
 * their private pages; every one of those documents must be private to shared caches. Their contexts also send a
 * synthetic cookie and `Authorization` to the site (`probes`). Then a guest, with and without JavaScript, opens the
 * same URLs. Returns the private markers, the guest documents and the probes.
 */
async function privacyJourney(browser: Browser, api: APIRequestContext, admin: ApiActor, testInfo: TestInfo):
  Promise<{ strings: string[]; guestHtml: string[]; probes: CredentialProbe[] }> {
  const { c, p } = await seeded(admin, '100.00');
  const addresses = await AddressApi.register(api);
  const a = addresses.user;
  const fullName = syntheticFullName();
  await ProfileApi.forUser(api, a).save({ fullName });
  const address = syntheticAddress();
  expect((await addresses.create(address)).status()).toBe(201);
  const b = await registerThroughApi(api);
  grantRole(b.username, 'ADMIN');
  const storePaths = ['/', '/categories', `/categories/${c.id}`, `/products/${p.id}`, '/search'];

  const probes: CredentialProbe[] = [];
  for (const [user, privatePaths, staff] of
    [[a, ['/account'], false], [b, ['/staff/products', '/admin/users'], true]] as const) {
    const context: BrowserContext = await siteContext(browser, site);
    try {
      const signedPage = await context.newPage();
      probes.push(await probeSiteCredentials(context, site));
      if (staff) await signInStaff(signedPage, user);
      else {
        await signIn(signedPage, user.username, user.password);
        await expect(signedPage).toHaveURL('/account');
      }
      await open(signedPage, '/');
      await expectSignedIn(signedPage, user.username);
      // Each load restores the session by rotating the refresh cookie; waiting for the signed-in header before the next
      // navigation keeps a navigation from aborting a rotation in flight (the reused old cookie would end the session).
      for (const path of storePaths) {
        expectPrivate(await open(signedPage, path), path);
        await expectSignedIn(signedPage, user.username);
      }
      for (const path of privatePaths) {
        expectPrivate(await open(signedPage, path), path);
        await settleSite(signedPage, adapter);
      }
      await probes.at(-1)!.sent();
    } finally {
      await context.close();
    }
  }

  const guestHtml: string[] = [];
  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({ baseURL: site.origin, javaScriptEnabled });
    try {
      const guest = await context.newPage();
      for (const path of [...storePaths, '/account', '/staff/products']) {
        const response = await guest.goto(path);
        expect(response, path).not.toBeNull();
        guestHtml.push(await response!.text());
        if (javaScriptEnabled) guestHtml.push(await guest.content());
      }
      await settleSite(guest, adapter);
    } finally {
      await context.close();
    }
  }
  await testInfo.attach('privacy-journey.json', {
    body: JSON.stringify({ storePaths, guestDocuments: guestHtml.length }), contentType: 'application/json',
  });
  return { strings: [a.username, fullName, a.mobile, address.addressLine, b.username, 'Bearer'], guestHtml, probes };
}

test('E2E-20-19 E2E-20-20 E2E-20-21 a guest never receives a signed-in person\'s data, private pages are not shareable, '
  + 'only the five public reads are keyed, and nothing is cached on disk',
  t20('@t20-T6', '@regression', '@regression-r1-20'), async ({ actors, api, browser }, testInfo) => {
    test.setTimeout(180_000);
    adapter.mode('pass');
    const admin = await actors('admin');
    const since = Date.now();
    adapter.reset();
    const { strings, guestHtml, probes } = await privacyJourney(browser, api, admin, testInfo);

    expect(guestHtml.length, 'the guest documents were read').toBeGreaterThan(0);
    guestHtml.forEach((html, index) => {
      strings.forEach((marker, markerIndex) => {
        expect(html.includes(marker), `guest document ${index} holds private marker ${markerIndex}`).toBe(false);
      });
    });
    for (const [index, probe] of probes.entries()) {
      await expectCredentialsStopAtSite(probe, adapter, `signed-in context ${index + 1}`);
    }

    const keyed = adapter.seen().filter((request) => request.cv !== null);
    expect(keyed.length, 'at least one read carries a valid cv').toBeGreaterThan(0);
    const { generation } = await catalogVersion(api);
    // `cvPresent` is the raw query check, so a malformed `cv` (which `parseCv` turns into null) still counts here.
    for (const request of adapter.seen().filter((entry) => entry.cvPresent)) {
      expect(['categories', 'categoryPage', 'product', 'offers', 'mostSold'], `${request.kind} may carry cv`)
        .toContain(request.kind);
      expect(request.cv, `${request.kind} carries a well-formed cv`).not.toBeNull();
      expect(request.cv!.generation).toBe(generation);
    }
    expect(fetchCacheFilesSince(since), 'no fetch-cache file is written').toEqual([]);
  });

test('E2E-20-05 E2E-20-23 a malformed or future cv from a browser cannot poison the cache, and the API ignores it',
  t20('@t20-T5', '@t20-T6', '@t20-api', '@regression', '@regression-r1-20', '@cross-17-20', '@cross-18-20'),
  async ({ actors, api, page }) => {
    adapter.mode('pass');
    const admin = await actors('admin');
    const { c, p: seededProduct } = await seeded(admin, '100.00');
    let p = seededProduct;

    await test.step('the five reads ignore cv, including malformed values', async () => {
      const version = await catalogVersion(api);
      const valid = `${version.generation}.${version.version}.${version.businessDate}`;
      expect(parseCv(`?cv=${valid}`), 'the key the site sends').not.toBeNull();
      const paths = ['/api/categories', `/api/categories/${c.id}/products`, `/api/products/${p.id}`,
        '/api/discounted-products', '/api/most-sold-products'];
      const joined = (path: string, query: string) => `${path}${path.includes('?') ? '&' : '?'}${query}`;
      for (const path of paths) {
        const plain = await api.get(path);
        expect(plain.status(), path).toBe(200);
        const expected = await plain.json() as unknown;
        for (const value of [valid, 'x'.repeat(300), '%E0%A6%95', '%00', '1.2.3.4', '../../']) {
          const keyed = await api.get(joined(path, `cv=${value}`));
          expect(keyed.status(), `${path} with cv=${value.slice(0, 20)}`).toBe(200);
          expect(keyed.headers()['cache-control'], path).toBe('no-store');
          expect(await keyed.json(), `${path} with cv=${value.slice(0, 20)}`).toEqual(expected);
        }
      }
      const paged = await api.get(`/api/categories/${c.id}/products?page=0&cv=${valid}`);
      expect(paged.status()).toBe(200);
      expect((await paged.json() as { page: number }).page).toBe(0);
    });

    await test.step('the site keys its reads only from the API', async () => {
      adapter.reset();
      await open(page, `/products/${p.id}?cv=evil`);
      await expect(storefront(page).heading).toHaveText(p.name);
      await open(page, `/?cv=${'9'.repeat(30)}`);
      await settleSite(page, adapter);
      const keys = adapter.seen().filter((request) => request.cv !== null).map((request) => request.cv);
      expect(keys.length, 'the site keyed its reads').toBeGreaterThan(0);
      const version = await catalogVersion(api);
      for (const key of keys) expect(key, 'the key comes only from the API').toEqual(version);
      expect(adapter.seen().filter((request) => request.kind === 'product' || request.kind === 'categories'
        || request.kind === 'offers' || request.kind === 'mostSold').every((request) => request.cv !== null),
        'every cached read is keyed').toBe(true);

      // A well-formed hostile key: the next version the API will hand out. If the site used it, the entry it filled now
      // would be served after the next edit. The bump first makes the current key cold: with working caching, the warm
      // entries from the loads above would otherwise answer this load with no upstream read to inspect.
      expect(bumpCatalogVersion(), 'the SQL helper found the table').toBe(true);
      const current = await catalogVersion(api);
      const future = `${current.generation}.${versionNumber(current) + BigInt(1)}.${current.businessDate}`;
      adapter.reset();
      await open(page, `/products/${p.id}?cv=${future}`);
      await expect(storefront(page).heading).toHaveText(p.name);
      await settleSite(page, adapter);
      const hostile = adapter.seen().filter((request) => request.cvPresent);
      expect(hostile.length, 'the site keyed its reads under the hostile URL').toBeGreaterThan(0);
      for (const request of hostile) {
        expect(request.cv, `${request.kind} uses the API's current key, not the URL's`).toEqual(current);
      }

      p = await updateProduct(admin, p, { name: `Hostile ${token()}` });
      await open(page, `/products/${p.id}`);
      await expect(storefront(page).heading, 'no entry was filled under the future key').toHaveText(p.name);
    });
  });

test('E2E-20-16 E2E-20-24 when the version read fails, pages show current data uncached with one warning and no '
  + 'catalog text in the logs, then caching resumes',
  failures('@regression-r1-20'), async ({ actors, page }, testInfo) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { c, p } = await seeded(admin, '120.00', `Outage ${token()}`);
    const details = `/products/${p.id}`;
    const view = storefront(page);
    await warm(page, details);
    const apiMark = apiLogMark();
    const siteMark = site.outputMark();
    const oldName = p.name;
    const newName = `Outage renamed ${token()}`;
    let renamed = p;
    try {
      adapter.mode('version-500');
      renamed = await updateProduct(admin, p, { name: newName });
      for (let index = 0; index < 2; index += 1) {
        expect(await productReads(page, details), `reload ${index + 1} reads the Product again`).toBe(1);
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

    const recoveredName = `Logged ${token()}`;
    await updateProduct(admin, renamed, { name: recoveredName });
    await warm(page, details);
    await expect(view.heading).toHaveText(recoveredName);

    expectNoCatalogLeak(apiLogEntriesSince(apiMark),
      { ids: [p.id, c.id], names: [oldName, newName, recoveredName, c.name] }, 'API log');
    const siteOutput = site.outputSince(siteMark);
    expectSiteLog(siteOutput, 1, 'version read failure');
    // Next's own `Failed to set fetch cache` line prints the URL and key; it is not ours, so it is attached, not failed.
    const cacheSetFailures = siteOutput.split(/\r?\n/).filter((line) => line.includes('Failed to set fetch cache'));
    if (cacheSetFailures.length > 0) {
      await testInfo.attach('next-fetch-cache-set-failures.txt', {
        body: cacheSetFailures.join('\n'), contentType: 'text/plain',
      });
    }
  });

test('E2E-20-17 when the whole API is down, no cached catalog page is served as if current', failures(),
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

test('E2E-20-18 a site restart neither loses correctness nor serves an older key', failures(),
  async ({ actors, page }) => {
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

test('E2E-20-29 a malformed 200 for a cached read is never shown or pinned', failures(),
  async ({ actors, page }, testInfo) => {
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
      // Metadata and page each load the Product. The first cached read misses and reads upstream (1); the other gets
      // the stored bad 200 from the cache (0); each then retries once with no-store (2). Without the retry this would
      // be 1. The recovery step below (exactly one read) proves the stored bad body is not used.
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
