import type { APIRequestContext, Page } from '@playwright/test';
import { bumpCatalogVersion } from './catalogCacheSupport';
import { ApiActor, createCategory, expect, test, token, type Product } from './catalogSupport';
import { discountApi, discountDraft, dateOffset } from './discountSupport';
import { homeOffers, offerProduct, resetOffers } from './homeOffersSupport';
import {
  awaitMostSoldRun, cleanupSales, closeDesk, homeMostSold, mostSoldCopy, openDesk, outrank, soldOnDay, soldPaid,
  startMostSoldAdapter, type MostSoldMode, type SalesDesk,
} from './mostSoldSupport';
import { dhakaDay } from './refundSupport';
import { startStorefront } from './storefrontServer';
import { storefront } from './storefrontSupport';
import { apiUrl, mostSoldOutagePort } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 49 T6 failure cases (E2E-49-42): a second `next start` from the main run's build on its own shifted port reads the
 * API through a loopback adapter that can answer only the Most Sold read as an empty ranking, a `500`, malformed JSON or a
 * wrong shape, or drop the whole API. The homepage must answer 200 without the row (and without any other promotional row
 * or error text), keep Categories, Offers and the category bar, and show the row again on the next load. Serial: the server,
 * the adapter and the one counted sale are shared by the tests. The sale is removed in `afterAll`.
 *
 * Written test-first on 2026-12-19. Before the feature the pass-mode control fails: the homepage has no Most Sold row.
 */
const t6 = { tag: ['@t49', '@t49-T6', '@regression'] };

test.describe.configure({ mode: 'serial' });

let today: ReturnType<typeof dhakaDay>;
let http: APIRequestContext | undefined;
let desk: SalesDesk | undefined;
let sold: Product;
let offer: Product;
let adapter: Awaited<ReturnType<typeof startMostSoldAdapter>> | undefined;
let site: Awaited<ReturnType<typeof startStorefront>> | undefined;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(480_000);
  await waitUntilAwayFromDhakaMidnight();
  today = dhakaDay();
  http = await playwright.request.newContext({ baseURL: apiUrl });
  const admin = await ApiActor.open(http, 'admin');
  await resetOffers(admin);
  const mark = token();
  const category = await createCategory(admin, `Most Sold outage ${mark}`);
  offer = await offerProduct(admin, category.id, `Most Sold outage ${mark} offer`, '100.00');
  await discountApi(admin).create(discountDraft('PRODUCT', offer.id));
  sold = await offerProduct(admin, category.id, `Most Sold outage ${mark} sold`, '100.00');
  desk = await openDesk(http, admin);
  const when = soldOnDay(dateOffset(today.today, -1));
  await soldPaid(desk, sold, 30, when);
  await outrank(desk, [{ product: sold, units: 30 }], when);
  await awaitMostSoldRun();
  adapter = await startMostSoldAdapter();
  site = await startStorefront(mostSoldOutagePort, adapter.origin);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  try {
    await site?.stop();
  } finally {
    try { await adapter?.close(); } finally {
      try {
        if (desk) await cleanupSales(desk, [sold], today.today);
      } finally {
        try { if (desk) await closeDesk(desk); } finally { await http?.dispose(); }
      }
    }
  }
});

/** Sets the adapter's mode, then bumps the catalog version (Ticket 20) so the next load cannot reuse a read cached before it. */
function switchMode(mode: MostSoldMode): void {
  adapter!.mode(mode);
  bumpCatalogVersion();
}

/** Opens `/` on the outage server and returns the document status. */
async function open(page: Page): Promise<number> {
  const response = await page.goto(`${site!.origin}/`);
  expect(response, 'a response for /').not.toBeNull();
  return response!.status();
}

test('E2E-49-42 when only the Most Sold read fails or is empty, home answers 200 without the row and recovers on the next load',
  t6, async ({ page }) => {
    const view = storefront(page);
    const offers = homeOffers(page);
    const most = homeMostSold(page);
    switchMode('pass');
    expect(await open(page)).toBe(200);
    await expect(most.card(sold.name), 'positive control: the counted Product is in the row').toBeVisible();
    expect(adapter!.mostSoldReads(), 'the Next server read the ranking').toBeGreaterThan(0);

    for (const mode of ['empty', '500', 'malformed', 'wrong-shape'] as const) {
      const before = adapter!.mostSoldReads();
      switchMode(mode);
      expect((await page.reload())?.status(), mode).toBe(200);
      await expect(most.section, `${mode}: no Most Sold row`).toHaveCount(0);
      await expect(page.getByRole('heading', { name: mostSoldCopy.title, exact: true }), mode).toHaveCount(0);
      for (const absent of mostSoldCopy.absentRows) await expect(page.getByText(absent, { exact: true }), `${mode}: ${absent}`).toHaveCount(0);
      await expect(view.homeCategories, mode).toBeVisible();
      await expect(view.categoryNav, mode).toHaveCount(1);
      await expect(offers.card(offer.name), `${mode}: Offers are kept`).toBeVisible();
      await expect(view.heading).toHaveText('Medi Wish');
      await expect(view.errorTitle).toHaveCount(0);
      await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|NOT_FOUND|fetch failed|49000000-0000-4000-8000-000000000049/);
      expect(adapter!.mostSoldReads(), `the ${mode} read reached the adapter`).toBeGreaterThan(before);
    }

    switchMode('pass');
    expect((await page.reload())?.status()).toBe(200);
    await expect(most.card(sold.name), 'the row returns').toBeVisible();
    await expect(offers.card(offer.name)).toBeVisible();
  });

test('E2E-49-42 when the whole API goes down, home still answers 200 with no row, Categories or error text, then recovers',
  t6, async ({ page }) => {
    const view = storefront(page);
    const most = homeMostSold(page);
    switchMode('pass');
    expect(await open(page)).toBe(200);
    await expect(most.card(sold.name)).toBeVisible();

    switchMode('down');
    expect((await page.reload())?.status()).toBe(200);
    await expect(most.section).toHaveCount(0);
    await expect(view.categoryNav).toHaveCount(0);
    await expect(view.homeCategories).toHaveCount(0);
    await expect(view.errorTitle).toHaveCount(0);
    await expect(view.heading).toHaveText('Medi Wish');
    await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|fetch failed/);

    switchMode('pass');
    expect((await page.reload())?.status()).toBe(200);
    await expect(most.card(sold.name)).toBeVisible();
    await expect(view.homeCategories).toBeVisible();
  });
