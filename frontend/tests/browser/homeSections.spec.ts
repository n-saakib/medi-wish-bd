import { once } from 'node:events';
import { createServer } from 'node:http';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { bumpCatalogVersion } from './catalogCacheSupport';
import {
  ApiActor, createCategory, expect, findCategory, staffContext, tabTo, test, token, updateCategory,
  type Product,
} from './catalogSupport';
import { expectTargets, horizontalOverflow, test as cartTest } from './cartSupport';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';
import { dateOffset, discountApi, discountDraft } from './discountSupport';
import { settledGoto, userContext } from './dispatchSupport';
import {
  cardFacts, discountedProducts, expectOffers, homeOffers, offerProduct, offersPath, offersRead, resetOffers, type CardFacts,
} from './homeOffersSupport';
import { validJpeg, validPng } from './imageFixtures';
import {
  awaitMostSoldRun, checkPublicBody, cleanupSales, closeDesk, expectParity, homeMostSold, mostSoldApi, mostSoldCopy,
  mostSoldFailure, mostSoldProducts, mostSoldRoutes, openDesk, outrank, reportsMostSold, soldOnDay, soldPaid, stubMostSold,
  type Sale, type SalesDesk,
} from './mostSoldSupport';
import { uploadImage } from './productImageSupport';
import { expectKeyboardOrder } from './profileSupport';
import { dhakaDay } from './refundSupport';
import { awaitReportSettled, displayFigures, figuresOf, openReports, reportApi, reportUi } from './reportsSupport';
import { startStorefront } from './storefrontServer';
import {
  aboutRows, expectPublicJson, firstCategories, openStorefront, publicCatalog, seedCategory, serverHtml, storefront,
} from './storefrontSupport';
import { registerThroughApi, watchPage } from './support';
import { apiUrl, frontendUrl, homeOffersOutagePort } from './testApi';

/**
 * The homepage's Offers and Most Sold sections on the built Next server against the real jar and PostgreSQL. Offers cases
 * start from zero active Discounts; the Most Sold ranking is global, so its cases size their Products above every other
 * with `outrank` and remove their sales afterwards. Every absence check follows a proof that the section was there.
 */
test.beforeAll(async () => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
});

/** The card facts of an image-less Paracetamol strip (the `offerProduct` defaults). */
function strip(product: { id: string; name: string }, price: string, was: string, badge: string,
               mrp: string | null = null): CardFacts {
  return { name: product.name, href: `/products/${product.id}`, generic: 'Paracetamol', unit: 'Strip of 10 tablets', price,
    was, badge, mrp };
}

test('E2E-18-05 E2E-18-06 E2E-18-10 E2E-18-21 an Admin Discount shows the same price on home, category and Product pages, a change shows on reload, and ending the last one removes the section',
  { tag: ['@t18', '@t18-T5', '@t18-ui', '@smoke', '@cross-16-18', '@cross-17-18'] }, async ({ actors, api, page, browser }) => {
    const admin = await actors('admin');
    const view = storefront(page);
    const offers = homeOffers(page);
    const offersCalls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/discounted-products')) offersCalls.push(request.url());
    });

    await test.step('a Product Discount shows the same card on home, the category page and the Product page', async () => {
      await resetOffers(admin);
      const started = Date.now();
      const mark = token();
      const category = await createCategory(admin, `Offers ${mark}`);
      const napa = await offerProduct(admin, category.id, `Offer ${mark} Napa`, '150.00', '160.00');
      await discountApi(admin).create(discountDraft('PRODUCT', napa.id, { kind: 'PERCENTAGE', value: '10' }));
      const flat = await offerProduct(admin, category.id, `Offer ${mark} Flat`, '80.00');
      await discountApi(admin).create(discountDraft('PRODUCT', flat.id, { kind: 'FLAT', value: '20.00' }));
      const flatFacts = strip(flat, '৳60.00', '৳80.00', '৳20.00 OFF');
      const napaFacts = strip(napa, '৳135.00', '৳150.00', '10% OFF', 'MRP ৳160.00');

      // The browser never calls the offers route: the list comes in the server HTML.
      const signedOutLoad = ['200 GET /api/auth/csrf', '204 POST /api/auth/refresh'];
      const watch = watchPage(page);
      await openStorefront(page, '/');
      await expect(offers.section).toBeVisible();
      await expect(offers.heading).toBeVisible();
      await expectOffers(page, [flatFacts, napaFacts]);
      await expect(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Sign in' })).toBeVisible();
      await watch.expectSeen({ consoleErrors: [], responses: signedOutLoad });
      expect(offersCalls).toEqual([]);
      expect((await page.reload())?.status()).toBe(200);
      await expectOffers(page, [flatFacts, napaFacts]);
      await watch.expectSeen({ consoleErrors: [], responses: signedOutLoad });
      expect(offersCalls).toEqual([]);
      expect((await discountedProducts(api)).map((card) => [card.id, card.price.price]))
        .toEqual([[flat.id, '60.00'], [napa.id, '135.00']]);

      await offers.card(flat.name).getByRole('link', { name: flat.name, exact: true }).click();
      await expect(page).toHaveURL(`/products/${flat.id}`);
      await expect(view.heading).toHaveText(flat.name);
      await expect(view.price.first()).toHaveText('৳60.00');
      expect(Date.now() - started, 'the smoke path, seeding included, under 30 s').toBeLessThan(30_000);

      await openStorefront(page, `/categories/${category.id}`);
      expect(await cardFacts(view.card(napa.name))).toEqual(napaFacts);
      expect(await cardFacts(view.card(flat.name))).toEqual(flatFacts);

      await openStorefront(page, `/products/${napa.id}`);
      await expect(view.price.first()).toHaveText('৳135.00');
      await expect(view.wasPrice).toContainText('৳150.00');
      await expect(view.badge).toHaveText('10% OFF');
      await expect(view.mrpLabel).toHaveText('MRP ৳160.00');
      await expect.poll(() => aboutRows(view.about)).toContainEqual(['Sale unit', 'Strip of 10 tablets']);

      await openStorefront(page, '/');
      expect((await page.reload())?.status()).toBe(200);
      await expectOffers(page, [flatFacts, napaFacts]);
    });

    await test.step('a Category Discount lists that Category\'s Products, server-rendered, with no curated row', async () => {
      await resetOffers(admin);
      const mark = token();
      const shelf = await seedCategory(admin, 2, { name: `Shelf ${mark}`, prefix: `Shelf ${mark}`, sellingPrice: '120.00' });
      const other = await createCategory(admin, `Plain ${mark}`);
      const plain = await offerProduct(admin, other.id, `Plain ${mark} item`, '120.00');
      await discountApi(admin).create(discountDraft('CATEGORY', shelf.category.id, { kind: 'PERCENTAGE', value: '25' }));
      const [aa, ab] = shelf.products;
      const expected = [aa, ab].map((product) => strip(product, '৳90.00', '৳120.00', '25% OFF'));

      await openStorefront(page, '/');
      await expectOffers(page, expected);
      await expect(offers.card(plain.name)).toHaveCount(0);

      const html = await serverHtml(browser, '/');
      expect(html.status).toBe(200);
      expect(html.html).toContain('id="offers"');
      // A Most Sold row may follow Offers (other specs' Orders), so the Offers cards are read inside `#offers`.
      expect(html.offerCardNames).toEqual([aa.name, ab.name]);
      expect(html.mainText).toContain('৳90.00');
      expect(html.mainText).toContain('25% OFF');

      await expect(offers.section.getByRole('link', { name: 'See all', exact: true })).toHaveCount(0);
      await expect(view.seeAll).toHaveCount(1);
      // One Most Sold row, after Offers, whenever the shared schema holds a ranking: no other promotional row.
      const mostSold = await page.locator('main section#most-sold').count();
      expect(mostSold).toBeLessThanOrEqual(1);
      expect(await view.main.innerText()).not.toMatch(/featured|best ?sell|trending|recommended|see today/i);
      await expect(view.main.locator('section')).toHaveCount(3 + mostSold);
      if (mostSold === 1) {
        expect(await page.locator('main section#offers + section#most-sold').count(), 'Most Sold follows Offers').toBe(1);
      }

      await updateCategory(admin, (await findCategory(admin, shelf.category.id))!, { active: false });
      expect((await page.reload())?.status()).toBe(200);
      await expectOffers(page, expected);
      await openStorefront(page, `/categories/${shelf.category.id}`, 404);
      await openStorefront(page, `/products/${aa.id}`);
      await expect(view.price.first()).toHaveText('৳90.00');
    });

    await test.step('ending, changing and adding Discounts updates cards, prices and order on reload', async () => {
      await resetOffers(admin);
      const mark = token();
      const left = await createCategory(admin, `Fresh ${mark} left`);
      const right = await createCategory(admin, `Fresh ${mark} right`);
      const a = await offerProduct(admin, left.id, `Fresh ${mark} A`, '200.00');
      let aDiscount = await discountApi(admin).create(discountDraft('PRODUCT', a.id, { value: '10' }));
      const b = await offerProduct(admin, right.id, `Fresh ${mark} B`, '100.00');
      const bDiscount = await discountApi(admin).create(discountDraft('PRODUCT', b.id, { value: '20' }));
      const expectHome = async (names: string[], prices: string[], badges: string[]) => {
        await expect(offers.nameLinks).toHaveText(names);
        await expect(offers.cards.locator('.price')).toHaveText(prices);
        await expect(offers.cards.locator('.badge-sale')).toHaveText(badges);
      };
      const expectAfterReload = async (names: string[], prices: string[], badges: string[]) => {
        expect((await page.reload())?.status()).toBe(200);
        await expectHome(names, prices, badges);
        expect((await discountedProducts(api)).map((card) => card.price.price)).toEqual(prices.map((price) => price.slice(1)));
      };

      await openStorefront(page, '/');
      await expectHome([b.name, a.name], ['৳80.00', '৳180.00'], ['20% OFF', '10% OFF']);

      aDiscount = await discountApi(admin).update(aDiscount, { value: '30' });
      await expectAfterReload([a.name, b.name], ['৳140.00', '৳80.00'], ['30% OFF', '20% OFF']);

      const wide = await discountApi(admin).create(discountDraft('CATEGORY', right.id, { kind: 'PERCENTAGE', value: '40' }));
      await expectAfterReload([b.name, a.name], ['৳60.00', '৳140.00'], ['40% OFF', '30% OFF']);

      await discountApi(admin).end(wide);
      await expectAfterReload([a.name, b.name], ['৳140.00', '৳80.00'], ['30% OFF', '20% OFF']);

      await discountApi(admin).end(aDiscount);
      await expectAfterReload([b.name], ['৳80.00'], ['20% OFF']);
      expect((await page.reload())?.status()).toBe(200);
      await expectHome([b.name], ['৳80.00'], ['20% OFF']);

      await discountApi(admin).end(bDiscount);
      expect((await page.reload())?.status()).toBe(200);
      await expect(offers.section).toHaveCount(0);
    });

    await test.step('with no offers the section is gone and category browsing still works', async () => {
      expect(await expectPublicJson(await offersRead(api))).toEqual({ items: [] });
      await expect(page.getByRole('heading', { name: 'Offers', exact: true })).toHaveCount(0);
      // The shared schema may hold a Most Sold ranking, whose cards are articles too: only Offers cards are counted.
      expect(await view.main.evaluate((main) => Array.from(main.querySelectorAll('article'))
        .filter((article) => !article.closest('#most-sold')).length)).toBe(0);
      await expect(view.emptyTitle).toHaveCount(0);
      await expect(view.errorTitle).toHaveCount(0);
      // Category tile names are other tests' data and may contain "Offers", and Most Sold card names are too; every other
      // part of main may not.
      expect(await view.main.evaluate((main) => Array.from(main.children)
        .filter((child) => child.id !== 'most-sold' && !child.querySelector('.cat-tile'))
        .map((child) => child.textContent ?? '').join(' '))).not.toMatch(/offer/i);
      await expect(view.heading).toHaveText('Medi Wish');
      await expect(view.main.getByText('Our online store is being prepared. Please check back soon.')).toBeVisible();

      const first = firstCategories(await publicCatalog(api).categories());
      await expect(view.homeCategories.locator('.cat-tile')).toHaveText(first.map((item) => item.name));
      await expect(view.seeAll).toHaveAttribute('href', '/categories');
      await view.homeCategories.locator('.cat-tile').first().click();
      await expect(page).toHaveURL(`/categories/${first[0].id}`);
      await expect(view.heading).toHaveText(first[0].name);

      const html = await serverHtml(browser, '/');
      expect(html.status).toBe(200);
      expect(html.html).not.toContain('id="offers"');
      expect(html.offerCardNames).toEqual([]);

      await openStorefront(page, '/');
      expect((await page.reload())?.status()).toBe(200);
      await expect(offers.section).toHaveCount(0);
      expect(offersCalls, 'no page of this journey called the offers route').toEqual([]);
    });
  });

/** Every request URL `page` sends, with whether it carried an Authorization header. */
function watchRequests(page: Page) {
  const seen: { url: URL; authorized: boolean }[] = [];
  const pending: Promise<void>[] = [];
  page.on('request', (request) => {
    pending.push(request.allHeaders().then((headers) => {
      seen.push({ url: new URL(request.url()), authorized: 'authorization' in headers });
    }, () => undefined));
  });
  return {
    async settled() { await Promise.all(pending); return seen; },
  };
}

cartTest('E2E-49-40 E2E-49-44 E2E-49-47 after a real run home ranks the Products and the Moderator Reports card matches; the server HTML has no units or Customer data and a Customer is turned away',
  { tag: ['@t49', '@t49-T5', '@smoke', '@regression', '@security', '@cross-20-49', '@cross-48-49', '@cross-50-49'] },
  async ({ browser, actors, api, page }) => {
    cartTest.setTimeout(480_000);
    const today = dhakaDay();
    const admin = await actors('admin');
    const desk = await openDesk(api, admin);
    const [x1, x2, x3, x4] = await mostSoldProducts(admin, 'Most Sold pages', 4);
    const when = soldOnDay(dateOffset(today.today, -1));
    const moderator = await staffContext(browser, 'moderator');
    const owner = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(moderator.user);
    const contexts = [moderator.context, owner.context];
    try {
      const sales: Sale[] = [{ product: x1, units: 30 }, { product: x2, units: 20 }, { product: x3, units: 10 }];
      for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
      const padding = await outrank(desk, sales, when);
      await awaitMostSoldRun();
      const expected = sales.map((sale) => ({ name: sale.product.name, id: sale.product.id, units: sale.units + 99 * padding }));

      const staff = await mostSoldApi(api).staff(mSession).read();
      const cards = await mostSoldApi(api).public.read();
      expectParity(cards, staff);
      expect(staff.items.slice(0, 3).map((row) => ({ name: row.name, id: row.productId, units: row.units })),
        'X1 > X2 > X3 with the units the test added by hand').toEqual(expected);

      const view = storefront(page);
      const most = homeMostSold(page);
      await cartTest.step('the server HTML already holds the ranked row, with no units or Customer data', async () => {
        const html = await serverHtml(browser, '/');
        expect(html.status).toBe(200);
        expect(html.html).toContain('id="most-sold"');
        expect(html.mostSoldCardNames.slice(0, 3)).toEqual(expected.map((row) => row.name));
        expect(html.mostSoldCardNames).toEqual(cards.map((card) => card.name));
        // the shared card already renders `<span class="unit">` (the Sale Unit), so the raw HTML is checked for the JSON
        // key with a number (also as it appears escaped inside a script payload) and the rendered text below for the word;
        // the staff card's column title `"units":"Units"` ships in the shared message bundle and is copy, not data
        const row = html.html.slice(html.html.indexOf('id="most-sold"'));
        expect(row, 'no units key in the row or its script payload').not.toMatch(/\\*"units\\*":\d/);
        for (const secret of [desk.customer.username, desk.customer.email, desk.tracked[0]]) {
          if (secret !== '') expect(html.html, 'no customer or Order data in the page').not.toContain(secret);
        }
      });

      await cartTest.step('an anonymous visitor sees the row after Offers, with Categories and the category bar', async () => {
        const watch = watchRequests(page);
        await openStorefront(page, '/');
        await expect(most.heading).toBeVisible();
        await expect(most.window).toBeVisible();
        expect(await most.names()).toEqual(cards.map((card) => card.name));
        await expect(most.ranks.nth(0)).toContainText('#1');
        await expect(most.ranks.nth(2)).toContainText('#3');
        await expect(view.homeCategories).toBeVisible();
        await expect(view.categoryNav).toHaveCount(1);
        const renderedRow = await most.section.innerText();
        expect(renderedRow, 'the rendered row names the Products').toContain(x1.name);
        expect(renderedRow, 'the rendered row shows no unit counts').not.toMatch(/\bunits?\b/i);
        const seen = await watch.settled();
        expect(seen.filter((entry) => entry.url.pathname.startsWith('/api/staff')), 'no staff request').toEqual([]);
        expect(seen.filter((entry) => entry.authorized), 'no request carried an Authorization header').toEqual([]);
      });

      await cartTest.step('the card opens the Product page and back returns to the same row', async () => {
        await most.card(x2.name).getByRole('link', { name: x2.name, exact: true }).click();
        await expect(page).toHaveURL(`/products/${x2.id}`);
        await page.goBack();
        await expect(most.heading).toBeVisible();
        expect((await most.names()).slice(0, 3)).toEqual(expected.map((row) => row.name));
      });

      await cartTest.step('a reload and a new context show the same list', async () => {
        expect((await page.reload())?.status()).toBe(200);
        expect((await most.names()).slice(0, 3)).toEqual(expected.map((row) => row.name));
        const other = await browser.newContext({ baseURL: frontendUrl });
        try {
          const second = await other.newPage();
          await openStorefront(second, '/');
          expect(await homeMostSold(second).names()).toEqual(cards.map((card) => card.name));
        } finally {
          await other.close();
        }
      });

      for (const [role, staffPage] of [['Moderator', moderator.page], ['Admin', owner.page]] as const) {
        await cartTest.step(`${role} reads the card in the homepage order with its freshness line`, async () => {
          await openReports(staffPage);
          const card = reportsMostSold(staffPage);
          await expect(card.heading).toBeVisible();
          await expect(card.headers).toHaveText(mostSoldCopy.columns);
          await expect(card.rows).toHaveCount(staff.items.length);
          const table = await card.table2d();
          expect(table.map((row) => row[1])).toEqual(staff.items.map((row) => row.name));
          expect(table.map((row) => row[3].replace(/,/g, ''))).toEqual(staff.items.map((row) => String(row.units)));
          await expect(card.section).toContainText(mostSoldCopy.freshness(staff.calculatedAt!, staff.windowStart!, staff.windowEnd!));
          await expect(card.alert).toHaveCount(0);
        });
      }

      await cartTest.step('the Reports totals are what the report route reads, with or without the card', async () => {
        const body = await reportApi(mSession).read({ period: 'LAST_30_DAYS' });
        const ui = reportUi(moderator.page);
        await openReports(moderator.page);
        await awaitReportSettled(moderator.page);
        await expect(ui.totals).toBeVisible();
        const shown = displayFigures(figuresOf(body));
        await expect(ui.tiles.orders.value).toHaveText(shown.orders);
        await expect(ui.tiles.original.value).toHaveText(shown.original);
        await expect(ui.tiles.collected.value).toHaveText(shown.collected);
        await expect(ui.tiles.refunded.value).toHaveText(shown.refunded);
        await expect(ui.tiles.net.value).toHaveText(shown.net);
        expect(await reportApi(mSession).read({ period: 'LAST_30_DAYS' }), 'the read did not move while the page was open')
          .toMatchObject(figuresOf(body));
      });

      const customer = await registerThroughApi(api);
      for (const [name, user] of [['Customer', customer], ['DeliveryPerson', desk.courier.user]] as const) {
        await cartTest.step(`${name} is sent to the account page and no Most Sold read is made`, async () => {
          const staffSide = await userContext(browser, user);
          contexts.push(staffSide.context);
          const watch = watchRequests(staffSide.page);
          await settledGoto(staffSide.page, mostSoldRoutes.reports);
          await expect(staffSide.page).toHaveURL(/\/account(\?|$)/);
          await expect(reportsMostSold(staffSide.page).section).toHaveCount(0);
          expect((await watch.settled()).filter((entry) => entry.url.pathname === mostSoldRoutes.staff)).toEqual([]);
        });
      }

      await cartTest.step('a signed-out visitor is sent to sign-in', async () => {
        const context = await browser.newContext({ baseURL: frontendUrl });
        contexts.push(context);
        const visitor = await context.newPage();
        const watch = watchRequests(visitor);
        await settledGoto(visitor, mostSoldRoutes.reports);
        await expect(visitor).toHaveURL(/\/sign-in(\?|$)/);
        expect((await watch.settled()).filter((entry) => entry.url.pathname === mostSoldRoutes.staff)).toEqual([]);
        const response = await api.get(`${apiUrl}${mostSoldRoutes.public}`);
        const publicCards = checkPublicBody(await response.json());
        expect(JSON.stringify(publicCards), 'the public body has no units').not.toMatch(/"units"/);
      });

      // E2E-49-49: no manual cache bump between the cached load and the reload.
      await cartTest.step('X4 now outsells X1 and the next run moves it first; a reload shows it', async () => {
        for (let round = 0; round <= padding; round += 1) await soldPaid(desk, x4, 99, when);
        await openStorefront(page, '/');
        expect((await most.names()).slice(0, 3), 'the cached homepage ranks X1 first').toEqual([x1.name, x2.name, x3.name]);
        await awaitMostSoldRun();
        const next = await mostSoldApi(api).public.read();
        expect(next[0].id, 'the API ranks X4 first').toBe(x4.id);
        expect((await page.reload())?.status()).toBe(200);
        expect((await most.names())[0], 'the reloaded homepage ranks X4 first').toBe(x4.name);
      });
    } finally {
      try { await cleanupSales(desk, [x1, x2, x3, x4], today.today); } finally {
        for (const context of contexts) await context.close();
        await mSession.dispose();
        await closeDesk(desk);
      }
      today.assertSameDay();
    }
  });

test.describe('five offers and ten ranked Products', () => {
  // One shared fixture, only read by these tests: five offers (one image with alt text, one without, one long name) and
  // ten Products with names over 60 characters, ranked by a real run.
  let today: ReturnType<typeof dhakaDay>;
  let http: APIRequestContext | undefined;
  let desk: SalesDesk | undefined;
  let offered: Product[] = [];
  let ranked: Product[] = [];

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(600_000);
    await waitUntilAwayFromDhakaMidnight();
    today = dhakaDay();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    const admin = await ApiActor.open(http, 'admin');
    await resetOffers(admin);
    const mark = token();
    const category = await createCategory(admin, `A11y ${mark}`);
    offered = [];
    for (const [name, value] of [['one', '50'], ['two', '40'], [`three ${'Extra long product name '.repeat(4)}`.trim(), '30'],
      ['four', '20'], ['five', '10']]) {
      const product = await offerProduct(admin, category.id, `A11y ${mark} ${name}`, '100.00');
      await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind: 'PERCENTAGE', value }));
      offered.push(product);
    }
    const front = await uploadImage(http, admin, offered[0].id, validPng(),
      { name: 'front.png', mimeType: 'image/png', altText: 'Front of the box' });
    expect(front.status(), 'image upload with alt text').toBe(201);
    const back = await uploadImage(http, admin, offered[1].id, validJpeg(), { name: 'back.jpg', mimeType: 'image/jpeg' });
    expect(back.status(), 'image upload without alt text').toBe(201);

    desk = await openDesk(http, admin);
    ranked = await mostSoldProducts(admin, `Accessibility ${token()} Most Sold Product with a long wrapping name`, 10);
    const when = soldOnDay(dateOffset(today.today, -1));
    const sales = ranked.map((product, index) => ({ product, units: 10 - index }));
    for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
    await outrank(desk, sales, when);
    await awaitMostSoldRun();
  });

  test.afterAll(async () => {
    test.setTimeout(240_000);
    try {
      if (desk) await cleanupSales(desk, ranked, today.today);
    } finally {
      try { if (desk) await closeDesk(desk); } finally { await http?.dispose(); }
    }
  });

  /** Focus is the amber ring. */
  type Stop = { inRow: boolean; index: number; isName: boolean; isAdd: boolean; isTile: boolean; visibleFocus: boolean };

  /** Presses Tab until the Add button of card `last` in `section#<id>`, at most `limit` times, and records every stop. */
  async function walkCards(page: Page, id: string, last: number, limit: number): Promise<Stop[]> {
    const recorded: Stop[] = [];
    for (let presses = 0; presses < limit; presses += 1) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate((sectionId) => {
        const element = document.activeElement as HTMLElement | null;
        const style = element ? getComputedStyle(element) : null;
        const card = element?.closest(`section#${sectionId} article`) ?? null;
        return {
          inRow: element?.closest(`section#${sectionId}`) != null,
          index: card ? Array.from(document.querySelectorAll(`section#${sectionId} article`)).indexOf(card) : -1,
          isName: element?.matches('a.name') ?? false,
          isAdd: (element?.matches('button') ?? false) && /^Add .+ to cart$/.test(element?.getAttribute('aria-label') ?? ''),
          isTile: element?.matches('.cat-tile') ?? false,
          visibleFocus: style !== null && style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 3
            && style.outlineColor === 'rgb(227, 155, 46)',
        };
      }, id);
      recorded.push(stop);
      if (stop.inRow && stop.index === last && stop.isAdd) break;
    }
    return recorded;
  }
  /** Each card once, in order: its name link, then its Add button, all with the focus ring. */
  function expectCardStops(recorded: Stop[], count: number): void {
    const stops = recorded.filter((stop) => stop.inRow);
    expect(stops.map((stop) => [stop.index, stop.isName ? 'name' : stop.isAdd ? 'add' : 'other']),
      'each card once, in order: its name link, then its Add button').toEqual(
      Array.from({ length: count }, (_, index) => index).flatMap((index) => [[index, 'name'], [index, 'add']]));
    for (const stop of stops) expect(stop.visibleFocus, 'the amber focus ring on every card stop').toBe(true);
  }
  async function expectColumns(page: Page, cards: Locator, count: number, width: number,
                               columns: number): Promise<void> {
    expect(await horizontalOverflow(page)).toBe(0);
    const boxes = (await Promise.all((await cards.all()).map((card) => card.boundingBox())))
      .filter((box): box is NonNullable<typeof box> => box !== null);
    expect(boxes).toHaveLength(count);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const top = Math.min(...boxes.map((box) => box.y));
    expect(new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x))).size).toBe(columns);
  }

  test('E2E-18-16 E2E-18-17 Tab reaches each Offers card once, name then Add, with focus ring; one h1, headings in order, a labelled region, image names and 44 px targets',
    { tag: ['@t18', '@t18-T7', '@t18-ui'] }, async ({ page }) => {
      const view = storefront(page);
      const offers = homeOffers(page);
      await openStorefront(page, '/');
      await expect(offers.cards).toHaveCount(5);

      await test.step('each card once, after every category tile; image links are skipped', async () => {
        const recorded = await walkCards(page, 'offers', 4, 160);
        expectCardStops(recorded, 5);
        const firstOffer = recorded.findIndex((stop) => stop.inRow);
        expect(recorded.slice(firstOffer).some((stop) => stop.isTile), 'every category tile before the Offers').toBe(false);
        await expect(offers.imageLinks).toHaveCount(5);
        for (const link of await offers.imageLinks.all()) {
          await expect(link).toHaveAttribute('aria-hidden', 'true');
          await expect(link).toHaveAttribute('tabindex', '-1');
        }
      });

      await test.step('Enter opens the Product; each card has only the one Add', async () => {
        expect((await page.reload())?.status()).toBe(200);
        await tabTo(page, offers.nameLinks.first());
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(`/products/${offered[0].id}`);
        await expect(view.heading).toHaveText(offered[0].name);

        await openStorefront(page, '/');
        await expect(offers.cards).toHaveCount(5);
        const offerButtons = await offers.section.locator('button').evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('aria-label')));
        expect(offerButtons, 'exactly one Add per offer card, in order').toEqual(
          offered.map((product) => `Add ${product.name} to cart`));
        await expect(offers.section.locator('input, select, textarea')).toHaveCount(0);
        await expect(offers.section.getByRole('link', { name: /add to cart|buy now|checkout|purchase/i })).toHaveCount(0);
        await expect(offers.section.locator('a[href*="/cart"], a[href*="/checkout"]')).toHaveCount(0);
        expect(await offers.section.innerText()).not.toMatch(/stock|availab|add to cart/i);
        const hrefs = await offers.section.locator('a[href]').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
        expect(hrefs.sort()).toEqual(offered.flatMap((product) => [`/products/${product.id}`, `/products/${product.id}`]).sort());
      });

      await test.step('headings, the labelled region, image names and targets', async () => {
        await expect(page.locator('h1')).toHaveCount(1);
        // A Most Sold row (one more H2 after Offers) exists whenever the shared schema holds a ranking.
        const headings = await view.main.locator('h1, h2, h3, h4, h5, h6').evaluateAll((elements) =>
          elements.map((heading) => `${heading.tagName} ${heading.textContent?.trim()}`));
        expect(headings.filter((heading) => heading !== 'H2 Most Sold')).toEqual(['H1 Medi Wish', 'H2 Categories', 'H2 Offers']);
        expect(headings.slice(3).every((heading) => heading === 'H2 Most Sold'), 'only Most Sold may follow Offers').toBe(true);
        await expect(offers.region).toHaveCount(1);
        expect(await offers.region.getAttribute('id')).toBe('offers');

        // The card's image sits in the aria-hidden image link (the name link names the card), so names are read as attributes.
        const names = await offers.section.locator('img, [role="img"]').evaluateAll((images) =>
          images.map((image) => (image.getAttribute('alt') ?? image.getAttribute('aria-label') ?? '').trim()));
        expect(names).toHaveLength(5);
        for (const name of names) expect(name, 'every Offers image has a name').not.toBe('');
        await expect(offers.cards.nth(0).locator('img')).toHaveAttribute('alt', 'Front of the box');

        for (const link of await offers.section.locator('a[href]').all()) {
          if (!await link.isVisible()) continue;
          const box = await link.boundingBox();
          expect(box, 'a measurable link target').not.toBeNull();
          expect(box!.height, `44 px minimum height for ${await link.getAttribute('href')}`).toBeGreaterThanOrEqual(44);
        }
      });
    });

  test('E2E-49-48 the Most Sold heading labels its section, ranks read as text, Tab reaches each card once with focus ring, targets are 44 px and the keyboard order holds',
    { tag: ['@t49', '@t49-T7', '@a11y', '@compat'] }, async ({ page }) => {
      const view = storefront(page);
      const most = homeMostSold(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await openStorefront(page, '/');
      await expect(most.cards).toHaveCount(10);

      await test.step('the section is named by its heading after the h1, and each rank reads as text', async () => {
        expect(ranked.every((product) => product.name.length > 60), 'every fixture name is over 60 characters').toBe(true);
        await expect(page.locator('h1')).toHaveCount(1);
        const headings = await view.main.locator('h1, h2, h3, h4, h5, h6').evaluateAll((elements) =>
          elements.map((heading) => `${heading.tagName} ${heading.textContent?.trim()}`));
        expect(headings[0]).toBe('H1 Medi Wish');
        expect(headings.indexOf(`H2 ${mostSoldCopy.title}`), 'the Most Sold h2 follows the h1').toBeGreaterThan(0);
        expect(headings.filter((heading) => heading === `H2 ${mostSoldCopy.title}`)).toHaveLength(1);
        await expect(most.region).toHaveCount(1);
        const labelledBy = await most.section.getAttribute('aria-labelledby');
        expect(labelledBy, 'the section names itself by its heading').not.toBeNull();
        await expect(most.heading).toHaveAttribute('id', labelledBy!);
        await expect(most.ranks).toHaveCount(10);
        for (let index = 0; index < 10; index += 1) {
          await expect(most.ranks.nth(index), `rank ${index + 1} is text, not an image or a colour`).toHaveText(
            new RegExp(`^\\s*${mostSoldCopy.rank(index + 1).replace('Rank ', 'Rank\\s*')}\\s*$`));
        }
      });

      await test.step('Tab reaches each card once; targets are 44 px; the page keeps its keyboard order', async () => {
        expectCardStops(await walkCards(page, 'most-sold', 9, 200), 10);
        const targets = await most.section.locator('a.name, button').all();
        expect(targets).toHaveLength(20);
        await expectTargets(targets);
        await expect(most.section.locator('input, select, textarea')).toHaveCount(0);
        await openStorefront(page, '/');
        // The header's Sign in link appears once the session check answers; arriving mid-walk it would shift every later stop.
        await expect(page.locator('header').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
        await expectKeyboardOrder(page);
      });
    });

  test('E2E-18-18 five offers fit without sideways scroll at 320, 375, 768 and 1280 px',
    { tag: ['@t18', '@t18-T7', '@t18-ui'] }, async ({ page }) => {
      const offers = homeOffers(page);
      for (const [width, columns] of [[320, 2], [375, 2], [768, 3], [1280, 5]]) {
        await test.step(`${width} px: ${columns} columns`, async () => {
          await page.setViewportSize({ width, height: 800 });
          await openStorefront(page, '/');
          await expect(offers.cards).toHaveCount(5);
          await expectColumns(page, offers.cards, 5, width, columns);
          const scrollers = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
            .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)
              && element.scrollWidth > element.clientWidth + 1 && !element.matches('.catnav .container'))
            .map((element) => `${element.tagName.toLowerCase()}.${element.className}`));
          expect(scrollers, 'only the category bar scrolls horizontally').toEqual([]);
        });
      }
    });

  test('E2E-49-48 ten long names fit at 375, 768 and 1280 px and at 200 % text; the Reports card fits at 375 px',
    { tag: ['@t49', '@t49-T7', '@a11y', '@compat'] }, async ({ page, browser }) => {
      test.setTimeout(240_000);
      const most = homeMostSold(page);
      for (const [width, columns] of [[375, 2], [768, 3], [1280, 5]]) {
        await test.step(`${width} px: ${columns} columns`, async () => {
          await page.setViewportSize({ width, height: 900 });
          await openStorefront(page, '/');
          await expect(most.cards).toHaveCount(10);
          await expectColumns(page, most.cards, 10, width, columns);
        });
      }

      await test.step('200 % text keeps the row inside the page at 375 and 1280 px', async () => {
        for (const width of [375, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await openStorefront(page, '/');
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await expect(most.cards).toHaveCount(10);
          expect(await horizontalOverflow(page), `200 % text at ${width} px`).toBe(0);
        }
      });

      await test.step('the Reports card has scoped column headers, fits, and its failure alert takes no focus', async () => {
        const staff = await staffContext(browser, 'moderator');
        const card = reportsMostSold(staff.page);
        try {
          await openReports(staff.page);
          await expect(card.rows).toHaveCount(10);
          await expect(card.headers).toHaveText(mostSoldCopy.columns);
          for (const header of await card.headers.all()) await expect(header).toHaveAttribute('scope', 'col');
          await expect(card.section.locator('tbody th, tbody td')).not.toHaveCount(0);
          expect(await horizontalOverflow(staff.page), 'Reports with ten rows at the default width').toBe(0);
          await staff.page.setViewportSize({ width: 375, height: 900 });
          expect(await horizontalOverflow(staff.page), 'Reports with ten rows at 375 px').toBe(0);

          const stop = await stubMostSold(staff.page, () => mostSoldFailure(500, 'INTERNAL_ERROR'));
          await openReports(staff.page);
          await expect(card.alert).toBeVisible();
          expect(await staff.page.evaluate(() => document.activeElement?.closest('[role="alert"]') ?? null),
            'the alert took no focus').toBeNull();
          await expectTargets([card.retry]);
          expect(await horizontalOverflow(staff.page), 'the failed card at 375 px').toBe(0);
          await stop();
        } finally {
          await staff.context.close();
        }
      });
    });
});

const readIds = { offers: '18000000-0000-4000-8000-000000000019', mostSold: '49000000-0000-4000-8000-000000000049' };
type Read = keyof typeof readIds;
type Failure = 'empty' | '500' | '404' | 'malformed' | 'wrong-shape';
type Mode = 'pass' | 'down' | { read: Read; failure: Failure };

/**
 * A loopback stand-in for the API: every path is forwarded to the run's API, except that `mode` fails one homepage read
 * or drops every connection (`down`). One adapter for both reads, because the two shared adapters cannot be chained.
 */
async function startReadsAdapter() {
  let mode: Mode = 'pass';
  const reads = { offers: 0, mostSold: 0 };
  const server = createServer((request, response) => {
    if (mode === 'down') {
      request.socket.destroy();
      return;
    }
    const url = request.url ?? '/';
    const pathname = new URL(url, apiUrl).pathname;
    const read: Read | null = pathname === offersPath ? 'offers' : pathname === mostSoldRoutes.public ? 'mostSold' : null;
    if (read) reads[read] += 1;
    if (read && mode !== 'pass' && mode.read === read) {
      const requestId = readIds[read];
      const { failure } = mode;
      const [status, body]: [number, string] = failure === 'empty' ? [200, JSON.stringify({ items: [] })]
        : failure === '500' ? [500, JSON.stringify({ code: 'INTERNAL_ERROR', message: 'x', requestId })]
        : failure === '404' ? [404, JSON.stringify({ code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId })]
        : failure === 'malformed' ? [200, 'not json'] : [200, JSON.stringify({ items: 'nope' })];
      response.writeHead(status, { 'Content-Type': 'application/json', 'X-Request-ID': requestId, 'Cache-Control': 'no-store' });
      response.end(body);
      return;
    }
    void (async () => {
      try {
        const upstream = await fetch(apiUrl + url, { method: request.method, headers: { Accept: request.headers.accept ?? '*/*' } });
        const headers: Record<string, string> = {};
        for (const name of ['content-type', 'x-request-id', 'cache-control']) {
          const value = upstream.headers.get(name);
          if (value !== null) headers[name] = value;
        }
        response.writeHead(upstream.status, headers);
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        request.socket.destroy();
      }
    })();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The API adapter did not bind a TCP port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    mode: (next: Mode) => { mode = next; },
    reads,
    close: () => new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

// A second `next start` from the main run's build on a shifted port reads the API through the adapter.
test.describe('home while reads fail', () => {
  let today: ReturnType<typeof dhakaDay>;
  let http: APIRequestContext | undefined;
  let desk: SalesDesk | undefined;
  let sold: Product;
  let offer: Product;
  let adapter: Awaited<ReturnType<typeof startReadsAdapter>> | undefined;
  let site: Awaited<ReturnType<typeof startStorefront>> | undefined;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(480_000);
    await waitUntilAwayFromDhakaMidnight();
    today = dhakaDay();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    const admin = await ApiActor.open(http, 'admin');
    await resetOffers(admin);
    const mark = token();
    const category = await createCategory(admin, `Outage ${mark}`);
    offer = await offerProduct(admin, category.id, `Outage ${mark} offer`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', offer.id));
    sold = await offerProduct(admin, category.id, `Outage ${mark} sold`, '100.00');
    desk = await openDesk(http, admin);
    const when = soldOnDay(dateOffset(today.today, -1));
    await soldPaid(desk, sold, 30, when);
    await outrank(desk, [{ product: sold, units: 30 }], when);
    await awaitMostSoldRun();
    adapter = await startReadsAdapter();
    site = await startStorefront(homeOffersOutagePort, adapter.origin);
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

  /** Sets the adapter's mode, then bumps the catalog version so the next load cannot reuse a read cached before it. */
  function switchMode(mode: Mode): void {
    adapter!.mode(mode);
    bumpCatalogVersion();
  }

  test('E2E-18-19 E2E-18-20 E2E-49-42 home answers 200 without Offers, without Most Sold, or without both and Categories when those reads or the API fail, then recovers',
    { tag: ['@chrome-only', '@t18', '@t18-T6', '@t18-ui', '@t49', '@t49-T6', '@regression'] }, async ({ page }) => {
      const view = storefront(page);
      const offers = homeOffers(page);
      const most = homeMostSold(page);
      const reload = async (label: string) => expect((await page.reload())?.status(), label).toBe(200);
      const expectAll = async () => {
        await expect(offers.card(offer.name).locator('.price')).toHaveText('৳90.00');
        await expect(most.card(sold.name), 'the counted Product is in the row').toBeVisible();
        await expect(view.homeCategories).toBeVisible();
      };

      switchMode('pass');
      const response = await page.goto(`${site!.origin}/`);
      expect(response, 'a response for /').not.toBeNull();
      expect(response!.status()).toBe(200);
      await expectAll();
      expect(adapter!.reads.offers, 'the Next server read the offers').toBeGreaterThan(0);
      expect(adapter!.reads.mostSold, 'the Next server read the ranking').toBeGreaterThan(0);

      await test.step('only the offers read fails: no Offers, everything else stays', async () => {
        for (const failure of ['500', '404', 'malformed', 'wrong-shape'] as const) {
          const before = adapter!.reads.offers;
          switchMode({ read: 'offers', failure });
          await reload(failure);
          await expect(offers.section, failure).toHaveCount(0);
          await expect(most.card(sold.name), failure).toBeVisible();
          await expect(view.homeCategories).toBeVisible();
          await expect(view.categoryNav).toHaveCount(1);
          await expect(view.heading).toHaveText('Medi Wish');
          await expect(view.errorTitle).toHaveCount(0);
          await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|NOT_FOUND|fetch failed|18000000-0000-4000-8000-000000000019/);
          expect(adapter!.reads.offers, `the ${failure} read reached the adapter`).toBeGreaterThan(before);
        }
        switchMode('pass');
        await reload('offers recovered');
        await expectAll();
      });

      await test.step('only the Most Sold read fails or is empty: no row, everything else stays', async () => {
        for (const failure of ['empty', '500', 'malformed', 'wrong-shape'] as const) {
          const before = adapter!.reads.mostSold;
          switchMode({ read: 'mostSold', failure });
          await reload(failure);
          await expect(most.section, `${failure}: no Most Sold row`).toHaveCount(0);
          await expect(page.getByRole('heading', { name: mostSoldCopy.title, exact: true }), failure).toHaveCount(0);
          for (const absent of mostSoldCopy.absentRows) {
            await expect(page.getByText(absent, { exact: true }), `${failure}: ${absent}`).toHaveCount(0);
          }
          await expect(view.homeCategories, failure).toBeVisible();
          await expect(view.categoryNav, failure).toHaveCount(1);
          await expect(offers.card(offer.name), `${failure}: Offers are kept`).toBeVisible();
          await expect(view.heading).toHaveText('Medi Wish');
          await expect(view.errorTitle).toHaveCount(0);
          await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|NOT_FOUND|fetch failed|49000000-0000-4000-8000-000000000049/);
          expect(adapter!.reads.mostSold, `the ${failure} read reached the adapter`).toBeGreaterThan(before);
        }
        switchMode('pass');
        await reload('ranking recovered');
        await expectAll();
      });

      await test.step('the whole API is down: no Offers, row, Categories or error text', async () => {
        switchMode('down');
        await reload('down');
        await expect(view.main).toBeVisible();
        await expect(offers.section).toHaveCount(0);
        await expect(most.section).toHaveCount(0);
        await expect(view.categoryNav).toHaveCount(0);
        await expect(view.homeCategories).toHaveCount(0);
        await expect(view.errorTitle).toHaveCount(0);
        await expect(view.heading).toHaveText('Medi Wish');
        await expect(view.main).not.toContainText(/digest|INTERNAL_ERROR|fetch failed/);
        switchMode('pass');
        await reload('recovered');
        await expectAll();
      });
    });
});
