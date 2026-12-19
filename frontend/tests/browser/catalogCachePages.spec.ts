import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Browser, Page, TestInfo } from '@playwright/test';
import {
  ApiActor, activeProduct, createCategory, expect, expectJson, getProduct, medicineDraft, test, token, updateCategory, updateProduct,
  priceProduct, type Category, type Product,
} from './catalogSupport';
import {
  catalogVersion, expectCredentialsStopAtSite, expectSignedIn, loadCount, loadCounts, probeSiteCredentials, settleSite,
  siteContext, startCachedSite, startCatalogAdapter,
  type CachedSite, type CatalogAdapter,
} from './catalogCacheSupport';
import { applyImport, expectReport, freshRow } from './catalogImportSupport';
import { csv } from './catalogImportFixtures';
import { dateOffset, dhakaToday, discountApi, discountDraft, publicPrice } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { pngFixture } from './imageFixtures';
import { publicImage, uploadImage, type ImageView } from './productImageSupport';
import { openSearch, searchApi, searchUi, typeQuery } from './searchSupport';
import {
  badgeText, expectPublicNotFound, firstCategories, openStorefront, publicCatalog, seedCategory, storefront, storefrontCopy, taka,
} from './storefrontSupport';
import { registerThroughApi, signIn } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 20 T5 page cases (E2E-20-07…15), in file order: a second `next start` from the main run's build on port 3118 reads
 * the API through a counting adapter, so each case can count the site's catalog reads. Failing-first: after warming,
 * a reload without an edit must not read again (+0), and the first reload after an edit reads exactly once (+1).
 */
const t5 = (cross: string[] = []) => ({ tag: ['@t20', '@t20-T5', '@t20-ui', ...cross] });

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
    for (const path of paths) {
      await open(page, path);
      await settleSite(page, adapter);
    }
  }, adapter, kinds);
}

/** The single-Product fixture most cases start from. */
async function seeded(admin: ApiActor, sellingPrice = '120.00'): Promise<{ c: Category; p: Product }> {
  const { category, products: [p] } = await seedCategory(admin, 1, { sellingPrice });
  return { c: category, p };
}

test('E2E-20-07 repeat views reuse cached catalog reads; the version is read once per document request',
  t5(['@cross-17-20', '@cross-18-20']), async ({ actors, api, browser }, testInfo) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { category: c, products: [p1] } = await seedCategory(admin, 2);
    await discountApi(admin).create(discountDraft('PRODUCT', p1.id));
    // Exact counts are per document request (U7): JavaScript is off, so no link prefetch adds requests. The guest
    // browser sends a synthetic cookie and Authorization to the site, so "no credentials reach the API" is checked
    // against credentials the site really received.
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

/**
 * Observation only (U7): one JavaScript-on load of the Product page after the counted steps; link prefetches of dynamic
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

/** E2E-20-07's steps on one guest page whose context carries the credential probe. */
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
  expect(adapter.reads('mostSold'), 'Ticket 49: the Most Sold read is cached like the offers').toBe(1);
  expect(adapter.reads('categoryPage')).toBe(1);
  await expectCredentialsStopAtSite(probe, adapter, 'repeat views');
}

test('E2E-20-08 a staff edit is visible on the next load to a guest and to a signed-in Customer',
  t5(['@cross-14-20', '@cross-17-20', '@cross-19-20']), async ({ actors, api, browser, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const fixture = await seeded(admin);
    const c = fixture.c;
    let p = fixture.p;
    const paths = [`/products/${p.id}`, `/categories/${c.id}`];
    for (const path of paths) await warm(page, path);

    const context = await siteContext(browser, site);
    try {
      const customerPage = await context.newPage();
      const customer = await registerThroughApi(customerPage.request);
      await signIn(customerPage, customer.username, customer.password);
      await expectSignedIn(customerPage, customer.username);
      for (const path of paths) await warm(customerPage, path);
      await expectSignedIn(customerPage, customer.username);

      expect(await visitCounts(page, paths, ['product', 'categoryPage']), 'a reload without an edit reads nothing')
        .toEqual({ product: 0, categoryPage: 0 });

      const newName = `Fresh ${token()}`;
      p = await updateProduct(admin, p, { name: newName });
      p = await priceProduct(admin, p, '99.00', '120.00');
      const before = adapter.reads('product');
      for (const viewer of [page, customerPage]) {
        await warm(viewer, paths[0]);
        await expect(storefront(viewer).heading).toHaveText(newName);
        await expect(storefront(viewer).price).toHaveText([taka('99.00')]);
        await warm(viewer, paths[1]);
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
    } finally {
      await context.close();
    }
  });

test('E2E-20-09 deactivating a Product removes it everywhere on the next load; reactivating restores it',
  t5(['@cross-17-20', '@cross-18-20', '@cross-19-20']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    await resetOffers(admin);
    const fixture = await seeded(admin, '150.00');
    const c = fixture.c;
    let p = fixture.p;
    await discountApi(admin).create(discountDraft('PRODUCT', p.id));
    const paths = ['/', `/categories/${c.id}`, `/products/${p.id}`];
    for (const path of paths) await warm(page, path);
    expect(await visitCounts(page, paths, ['offers', 'categoryPage', 'product']), 'a reload without an edit reads nothing')
      .toEqual({ offers: 0, categoryPage: 0, product: 0 });

    p = await updateProduct(admin, p, { active: false });
    await warm(page, `/products/${p.id}`, 404);
    await expect(storefront(page).notFoundTitle).toBeVisible();
    await warm(page, `/categories/${c.id}`);
    await expect(storefront(page).card(p.name)).toHaveCount(0);
    await warm(page, '/');
    await expect(homeOffers(page).card(p.name)).toHaveCount(0);
    expect(await searchApi(api).ids({ q: p.name })).not.toContain(p.id);
    await expectPublicNotFound(await api.get(`/api/products/${p.id}/price`));

    p = await updateProduct(admin, p, { active: true });
    await warm(page, `/products/${p.id}`);
    await expect(storefront(page).heading).toHaveText(p.name);
    await warm(page, `/categories/${c.id}`);
    await expect(storefront(page).card(p.name)).toHaveCount(1);
    await warm(page, '/');
    await expect(homeOffers(page).card(p.name)).toHaveCount(1);
  });

/**
 * Asserts the category bar shows exactly the first `navCategoryCount` active Categories the API lists now, then All
 * categories, and returns whether `c` is among them. The bar is checked against the live list rather than assuming `c`
 * sorts into it: Categories from other cases, browsers and `--repeat-each` share the schema, so `c` may not fit.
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

test('E2E-20-10 Category rename, deactivation and reactivation reach the nav, the list and the category page',
  t5(['@cross-16-20', '@cross-17-20']), async ({ actors, api, page }) => {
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
      expect(await visitCounts(page, paths, ['categories', 'categoryPage', 'product']),
        'a reload without an edit reads nothing').toEqual({ categories: 0, categoryPage: 0, product: 0 });

      c = await updateCategory(admin, c, { name: `0 0 Renamed ${token()}` });
      created.set(c.id, c);
      await warm(page, '/');
      // Unconditional on the list; in the bar too whenever the API's first Categories include `c`.
      await expectCurrentBar(page, api, c, 'renamed');
      await warm(page, '/categories');
      await expect(view.tiles.filter({ hasText: c.name })).toHaveCount(1);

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
    } finally {
      await deactivateCategories(admin, created);
    }
  });

test('E2E-20-11 Discount create, change and end update badges, prices and offers on the next load',
  t5(['@cross-16-20', '@cross-18-20', '@cross-19-20']), async ({ actors, api, page }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    adapter.mode('pass');
    await resetOffers(admin);
    const { c, p } = await seeded(admin, '200.00');
    const view = storefront(page);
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

test('E2E-20-12 an import or a staff edit that moves a Product changes which Category Discount applies',
  t5(['@cross-16-20', '@cross-21-20']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const c1 = await createCategory(admin);
    const c2 = await createCategory(admin);
    await discountApi(admin).create(discountDraft('CATEGORY', c1.id, { value: '10' }));
    await discountApi(admin).create(discountDraft('CATEGORY', c2.id, { value: '30' }));
    const p = await activeProduct(admin, medicineDraft(c1.id), '100.00');
    const view = storefront(page);
    const details = `/products/${p.id}`;
    await warm(page, details);
    await expect(view.price).toHaveText([taka('90.00')]);
    expect(await loadCount(page, () => open(page, details), adapter, 'product'), 'a reload without an edit reads nothing')
      .toBe(0);

    const imported = await freshRow(admin, p.id, { category: c2.name });
    await expectReport(await applyImport(api, admin, randomUUID(), 'move.csv', csv([imported])), { applied: true, updated: 1 });
    expect(await loadCount(page, () => open(page, details), adapter, 'product'), 'the import is read once').toBe(1);
    await expect(view.price).toHaveText([taka('70.00')]);
    await expect(view.badge).toHaveText(['30% OFF']);
    await warm(page, `/categories/${c2.id}`);
    await expect(view.card(p.name)).toHaveCount(1);
    await warm(page, `/categories/${c1.id}`);
    await expect(view.card(p.name)).toHaveCount(0);

    const moved = await getProduct(admin, p.id);
    await updateProduct(admin, moved, { categoryId: c1.id });
    expect(await loadCount(page, () => open(page, details), adapter, 'product'), 'the staff edit is read once').toBe(1);
    await expect(view.price).toHaveText([taka('90.00')]);
    await expect(view.badge).toHaveText(['10% OFF']);
    await warm(page, `/categories/${c1.id}`);
    await expect(view.card(p.name)).toHaveCount(1);
    await warm(page, `/categories/${c2.id}`);
    await expect(view.card(p.name)).toHaveCount(0);
  });

test('E2E-20-13 a replaced image shows its new id at once; the image route keeps its 60 s bound', t5(['@cross-15-20']),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { p } = await seeded(admin);
    const i1 = await expectJson<ImageView>(await uploadImage(api, admin, p.id, pngFixture(32, 24, 30)), 201);
    const details = `/products/${p.id}`;
    // The server document carries the image URL (src and preload); the browser's optimized load is not judged here.
    const first = await (await open(page, details)).text();
    await settleSite(page, adapter);
    expect(first.includes(i1.id), 'the first image is shown').toBe(true);
    expect(await loadCount(page, () => open(page, details), adapter, 'product'), 'a reload without an edit reads nothing')
      .toBe(0);

    const i2 = await expectJson<ImageView>(
      await uploadImage(api, admin, p.id, pngFixture(32, 24, 31), { replaces: i1.id }), 201);
    let after = '';
    expect(await loadCount(page, async () => { after = await (await open(page, details)).text(); }, adapter, 'product'),
      'the replacement is read once').toBe(1);
    expect(after.includes(i1.id), 'the replaced image is gone').toBe(false);
    expect(after.includes(i2.id), 'the new image is shown').toBe(true);
    expect((await api.get(publicImage(i2.url))).headers()['cache-control']).toBe('public, max-age=60');
  });

test('E2E-20-14 a new business date from the API forces fresh reads without any write',
  t5(['@cross-16-20', '@cross-18-20']), async ({ actors, browser }) => {
    const admin = await actors('admin');
    adapter.mode('pass');
    const { p } = await seeded(admin);
    const paths = ['/', `/products/${p.id}`];
    // Exact counts are per document request (U7): with JavaScript on, the Offers cards on `/` prefetch every offered
    // Product (shared database), and under a new date each prefetch is a miss, so `reads('product')` would count them.
    const context = await browser.newContext({ baseURL: site.origin, javaScriptEnabled: false });
    const page = await context.newPage();
    try {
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
  });

test('E2E-20-15 client-side navigation after an edit shows the new data', t5(['@cross-17-20']),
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
      // Only this Product's reads (U7): the Offers cards on `/` prefetch every offered Product in the shared database,
      // and after the edit each prefetch is a miss under the new version.
      const edited = `/api/products/${p.id}`;
      const editedReads = () => adapter.seen().filter((request) => request.path === edited).length;
      const before = editedReads();
      await clicked(page.getByRole('banner').getByRole('link', { name: storefrontCopy.siteTitle, exact: true }), '/');
      await settleSite(page, adapter);
      // Back to the Category by links only: through the bar when `c` is among the API's first Categories (shared
      // schema: other cases and repetitions may push it out), otherwise through All categories and its tile.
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
