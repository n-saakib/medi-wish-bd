import type { APIRequestContext, Page } from '@playwright/test';
import { bumpCatalogVersion } from './catalogCacheSupport';
import { ApiActor, createCategory, expect, test, token, type Product } from './catalogSupport';
import { discountApi, discountDraft } from './discountSupport';
import { homeOffers, offerProduct, resetOffers, startOffersAdapter } from './homeOffersSupport';
import { startStorefront } from './storefrontServer';
import { storefront } from './storefrontSupport';
import { apiUrl, homeOffersOutagePort } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 18 T6 failure cases (E2E-18-19, 20; D-7): a second `next start` from the main run's build on port 3117 (shifted like every test port, see `testApi`) reads
 * the API through a loopback adapter that can fail only the offers read or drop the whole API. Home must answer 200
 * without Offers and recover on the next reload. Serial: the server and adapter are shared by both tests.
 */
const t6 = { tag: ['@t18', '@t18-T6', '@t18-ui', '@regression'] };

test.describe.configure({ mode: 'serial' });

let http: APIRequestContext | undefined;
let only: Product;
let adapter: Awaited<ReturnType<typeof startOffersAdapter>> | undefined;
let site: Awaited<ReturnType<typeof startStorefront>> | undefined;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
  http = await playwright.request.newContext({ baseURL: apiUrl });
  const admin = await ApiActor.open(http, 'admin');
  await resetOffers(admin);
  const mark = token();
  const category = await createCategory(admin, `Outage ${mark}`);
  only = await offerProduct(admin, category.id, `Outage ${mark} only`, '100.00');
  await discountApi(admin).create(discountDraft('PRODUCT', only.id));
  adapter = await startOffersAdapter();
  site = await startStorefront(homeOffersOutagePort, adapter.origin);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  try {
    await site?.stop();
  } finally {
    try { await adapter?.close(); } finally { await http?.dispose(); }
  }
});

/**
 * Switches the adapter's mode, then bumps the catalog version (Ticket 20) so the next load cannot be answered from an
 * offers read cached before the switch. The bump runs SQL (`psql`); it is a no-op before the `catalog_version` table
 * exists. Never called from a `finally`, so a bump failure cannot hide an earlier one.
 */
function switchMode(mode: Parameters<NonNullable<typeof adapter>['mode']>[0]): void {
  adapter!.mode(mode);
  bumpCatalogVersion();
}

/** Opens `/` on the port-3117 server and returns the document status. */
async function open(page: Page): Promise<number> {
  const response = await page.goto(`${site!.origin}/`);
  expect(response, 'a response for /').not.toBeNull();
  return response!.status();
}

test('E2E-18-19 when only the offers read fails, home answers 200 with Categories and no Offers, then recovers', t6,
  async ({ page }) => {
    const view = storefront(page);
    const offers = homeOffers(page);
    switchMode('pass');
    expect(await open(page)).toBe(200);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
    expect(adapter!.offersReads(), 'the Next server read the offers').toBeGreaterThan(0);

    for (const mode of ['500', '404', 'malformed', 'wrong-shape'] as const) {
      const before = adapter!.offersReads();
      switchMode(mode);
      expect((await page.reload())?.status(), mode).toBe(200);
      await expect(offers.section, mode).toHaveCount(0);
      await expect(view.homeCategories).toBeVisible();
      await expect(view.categoryNav).toHaveCount(1);
      await expect(view.heading).toHaveText('Medi Wish');
      await expect(view.errorTitle).toHaveCount(0);
      await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|NOT_FOUND|fetch failed|18000000-0000-4000-8000-000000000019/);
      expect(adapter!.offersReads(), `the ${mode} read reached the adapter`).toBeGreaterThan(before);
    }

    switchMode('pass');
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
  });

test('E2E-18-20 when the whole API goes down, home still answers 200 without Offers or Categories, then recovers', t6,
  async ({ page }) => {
    const view = storefront(page);
    const offers = homeOffers(page);
    switchMode('pass');
    expect(await open(page)).toBe(200);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
    await expect(view.homeCategories).toBeVisible();

    switchMode('down');
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.section).toHaveCount(0);
    await expect(view.categoryNav).toHaveCount(0);
    await expect(view.homeCategories).toHaveCount(0);
    await expect(view.errorTitle).toHaveCount(0);
    await expect(view.heading).toHaveText('Medi Wish');

    switchMode('pass');
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
    await expect(view.homeCategories).toBeVisible();
  });
