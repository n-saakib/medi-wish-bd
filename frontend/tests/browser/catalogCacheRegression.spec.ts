import type { APIRequestContext, Browser, Page, TestInfo } from '@playwright/test';
import { AddressApi, syntheticAddress } from './addressSupport';
import {
  ApiActor, activeProduct, createCategory, expect, expectJson, medicineDraft, priceProduct, test, token, updateProduct,
  type Category, type Product,
} from './catalogSupport';
import {
  apiLogEntriesSince, apiLogMark, bumpCatalogVersion, catalogVersion, expectCredentialsStopAtSite, expectNoCatalogLeak, expectPrivate,
  expectSignedIn, expectSiteLog, fetchCacheFilesSince, probeSiteCredentials, settleSite, siteContext, startCachedSite,
  startCatalogAdapter, versionNumber, versionPath, type CachedSite, type CatalogAdapter,
} from './catalogCacheSupport';
import { publicPrice } from './discountSupport';
import { pngFixture } from './imageFixtures';
import { publicImage, uploadImage, type ImageView } from './productImageSupport';
import { ProfileApi, syntheticFullName } from './profileSupport';
import { searchApi } from './searchSupport';
import { expectPublicNotFound, openStorefront, publicApi, storefront, taka } from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff, signedInAdmin } from './support';
import { frontendUrl, grantRole } from './testApi';

/**
 * Ticket 20 T6 regression and privacy cases (E2E-20-19…24), in file order. E2E-20-19 and 22 use the main site (3115); 20, 21,
 * 23 and 24 use the cached site on 3118 behind the counting adapter. Nothing private or HTML is ever shareable, no
 * signed-in data reaches a guest, only the five public reads are cache-keyed, the key comes only from the API, and no
 * new log line exposes keys, URLs or catalog text.
 */
const t6 = (cross: string[] = []) => ({ tag: ['@t20', '@t20-T6', '@regression', '@regression-r1-20', ...cross] });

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

function open(page: Page, path: string, status = 200) {
  return openStorefront(page, `${site.origin}${path}`, status);
}

async function seeded(admin: ApiActor, sellingPrice = '100.00'): Promise<{ c: Category; p: Product }> {
  const c = await createCategory(admin, `Private ${token()}`);
  return { c, p: await activeProduct(admin, medicineDraft(c.id), sellingPrice) };
}

test('E2E-20-19 R1 api-private: private API responses are never shareable', t6(), async ({ actors, api }) => {
  const customer = await actors('customer');
  const admin = await actors('admin');
  const responses = {
    'GET /api/user/me': await customer.get('/api/user/me'),
    'GET /api/user/me/profile': await customer.get('/api/user/me/profile'),
    'GET /api/user/me/addresses': await customer.get('/api/user/me/addresses'),
    'GET /api/staff/me': await admin.get('/api/staff/me'),
    'GET /api/staff/products': await admin.get('/api/staff/products?page=0'),
    'GET /api/staff/discounts': await admin.get('/api/staff/discounts?status=ACTIVE&page=0&size=20'),
    'POST /api/admin/users/search': await admin.post('/api/admin/users/search', { page: 0, size: 20 }),
    'GET /api/auth/csrf': await api.get('/api/auth/csrf'),
  };
  for (const [label, response] of Object.entries(responses)) {
    expect(response.status(), label).toBe(200);
    expectPrivate(response, label);
  }
});

test('E2E-20-19 R1 api-public-fresh: always-fresh public reads are no-store, images keep their bound', t6(),
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const { c, p } = await seeded(admin);
    const image = await expectJson<ImageView>(await uploadImage(api, admin, p.id, pngFixture(32, 24, 40)), 201);
    const raw = publicApi(api);
    const fresh = {
      [versionPath]: await api.get(versionPath),
      'POST /api/products/search': await searchApi(api).raw({ q: p.name }),
      'GET /api/products/{id}/price': await api.get(`/api/products/${p.id}/price`),
      'GET /api/categories': await raw.categories(),
      'GET /api/categories/{id}/products': await raw.categoryPage(c.id),
      'GET /api/products/{id}': await raw.product(p.id),
      'GET /api/discounted-products': await api.get('/api/discounted-products'),
    };
    for (const [label, response] of Object.entries(fresh)) {
      expect(response.headers()['cache-control'], label).toBe('no-store');
    }
    expect((await api.get(publicImage(image.url))).headers()['cache-control']).toBe('public, max-age=60');
  });

test('E2E-20-19 R1 pages: store, account, staff and admin documents are never shareable', t6(),
  async ({ actors, browser, page }) => {
    const admin = await actors('admin');
    const { c, p } = await seeded(admin);
    await signedInAdmin(page);
    for (const path of ['/', '/categories', `/categories/${c.id}`, `/products/${p.id}`, '/search', '/staff/products',
      '/admin/users']) {
      const response = await page.goto(path);
      expect(response, path).not.toBeNull();
      expect(response!.status(), path).toBe(200);
      expectPrivate(response!, path);
    }
    const context = await browser.newContext({ baseURL: frontendUrl });
    try {
      const customerPage = await context.newPage();
      const customer = await registerThroughApi(customerPage.request);
      await signIn(customerPage, customer.username, customer.password);
      await expect(customerPage).toHaveURL('/account');
      const response = await customerPage.goto('/account');
      expect(response!.status()).toBe(200);
      expectPrivate(response!, '/account');
    } finally {
      await context.close();
    }
  });

type Markers = { strings: string[]; c: Category; p: Product };

type CredentialProbe = Awaited<ReturnType<typeof probeSiteCredentials>>;

/**
 * E2E-20-20's journey on 3118: Customer A (full name, mobile, one address) and Admin B each sign in on 3118 and open
 * the store pages and their private page; their contexts also send a synthetic cookie and `Authorization` to the site
 * (`probes`). Then a guest (and a JavaScript-off guest) opens the same URLs. Returns the private markers, the fixture,
 * the guest documents and the probes.
 */
async function privacyJourney(browser: Browser, api: APIRequestContext, admin: ApiActor, testInfo: TestInfo):
  Promise<Markers & { guestHtml: string[]; probes: CredentialProbe[] }> {
  const { c, p } = await seeded(admin);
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
  for (const [user, privatePath, staff] of [[a, '/account', false], [b, '/staff/products', true]] as const) {
    const context = await siteContext(browser, site);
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
        await open(signedPage, path);
        await expectSignedIn(signedPage, user.username);
      }
      await open(signedPage, privatePath);
      await settleSite(signedPage, adapter);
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
  return { strings: [a.username, fullName, a.mobile, address.addressLine, b.username, 'Bearer'], c, p, guestHtml, probes };
}

test('E2E-20-20 R1: a guest never receives a signed-in person\'s data from a cached store page', t6(),
  async ({ actors, api, browser }, testInfo) => {
    test.setTimeout(180_000);
    adapter.mode('pass');
    const admin = await actors('admin');
    const { strings, guestHtml, probes } = await privacyJourney(browser, api, admin, testInfo);
    guestHtml.forEach((html, index) => {
      strings.forEach((marker, markerIndex) => {
        expect(html.includes(marker), `guest document ${index} holds private marker ${markerIndex}`).toBe(false);
      });
    });
    for (const [index, probe] of probes.entries()) {
      await expectCredentialsStopAtSite(probe, adapter, `signed-in context ${index + 1}`);
    }
  });

test('E2E-20-21 R1: only the five public reads are cache-keyed, and the cache never touches disk', t6(),
  async ({ actors, api, browser }, testInfo) => {
    test.setTimeout(180_000);
    adapter.mode('pass');
    const admin = await actors('admin');
    const since = Date.now();
    adapter.reset();
    const { probes } = await privacyJourney(browser, api, admin, testInfo);
    const keyed = adapter.seen().filter((request) => request.cv !== null);
    expect(keyed.length, 'at least one read carries a valid cv').toBeGreaterThan(0);
    const { generation } = await catalogVersion(api);
    // `cvPresent` is the raw query check, so a malformed `cv` (which `parseCv` turns into null) still counts here.
    for (const request of adapter.seen().filter((entry) => entry.cvPresent)) {
      expect(['categories', 'categoryPage', 'product', 'offers', 'mostSold'], `${request.kind} may carry cv`).toContain(request.kind);
      expect(request.cv, `${request.kind} carries a well-formed cv`).not.toBeNull();
      expect(request.cv!.generation).toBe(generation);
    }
    for (const [index, probe] of probes.entries()) {
      await expectCredentialsStopAtSite(probe, adapter, `signed-in context ${index + 1}`);
    }
    expect(fetchCacheFilesSince(since), 'no fetch-cache file is written').toEqual([]);
  });

test('E2E-20-22 a stale open card does not change the authoritative price', t6(), async ({ actors, api, page }, testInfo) => {
  const admin = await actors('admin');
  let { p } = await seeded(admin);
  const view = storefront(page);
  await openStorefront(page, `/products/${p.id}`);
  await expect(view.price).toHaveText([taka('100.00')]);

  p = await priceProduct(admin, p, '80.00', null);
  await expect(view.price, 'an open page keeps what it shows').toHaveText([taka('100.00')]);
  expect((await publicPrice(api, p.id)).price).toBe('80.00');
  expect((await searchApi(api).search({ q: p.name })).items.find((item) => item.id === p.id)?.price.price).toBe('80.00');

  p = await updateProduct(admin, p, { active: false });
  await expectPublicNotFound(await api.get(`/api/products/${p.id}/price`));
  await expect(view.heading).toHaveText(p.name);
  await openStorefront(page, `/products/${p.id}`, 404);
  await expect(view.notFoundTitle).toBeVisible();
  testInfo.annotations.push({ type: 'AC3', description:
    'AC3 met by contract; the re-read at placement is owned by Ticket 25 AC4 and Ticket 23 AC3/AC4' });
});

test('E2E-20-23 malformed or hostile cv from a browser cannot poison the site\'s cache', t6(),
  async ({ actors, api, page }) => {
    adapter.mode('pass');
    const admin = await actors('admin');
    let { p } = await seeded(admin);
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
      || request.kind === 'offers' || request.kind === 'mostSold').every((request) => request.cv !== null), 'every cached read is keyed').toBe(true);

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

test('E2E-20-24 no new log line exposes keys, URLs or catalog text', t6(), async ({ actors, page }, testInfo) => {
  adapter.mode('pass');
  const admin = await actors('admin');
  const { c, p } = await seeded(admin);
  const oldName = p.name;
  const apiMark = apiLogMark();
  const siteMark = site.outputMark();
  const details = `/products/${p.id}`;
  await open(page, details);
  await settleSite(page, adapter);
  try {
    adapter.mode('version-500');
    for (let index = 0; index < 2; index += 1) await open(page, details);
  } finally {
    adapter.mode('pass');
  }
  const newName = `Logged ${token()}`;
  await updateProduct(admin, p, { name: newName });
  await open(page, details);
  await expect(storefront(page).heading).toHaveText(newName);
  await settleSite(page, adapter);

  expectNoCatalogLeak(apiLogEntriesSince(apiMark), { ids: [p.id, c.id], names: [oldName, newName, c.name] }, 'API log');
  const siteOutput = site.outputSince(siteMark);
  expectSiteLog(siteOutput, 1, 'journey');
  // Next's own `Failed to set fetch cache` line prints the URL and key; it is not ours, so it is attached, not failed.
  const cacheSetFailures = siteOutput.split(/\r?\n/).filter((line) => line.includes('Failed to set fetch cache'));
  if (cacheSetFailures.length > 0) {
    await testInfo.attach('next-fetch-cache-set-failures.txt', {
      body: cacheSetFailures.join('\n'), contentType: 'text/plain',
    });
  }
});
