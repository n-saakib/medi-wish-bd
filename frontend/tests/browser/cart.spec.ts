import type { Locator, Page } from '@playwright/test';
import { createCategory, expect, tabTo, token, type ApiActor } from './catalogSupport';
import {
  accountCartUi, addFromCard, addFromProductPage, cardCart, cartApi, cartCopy, cartRoute, cartUi, deactivateProduct, expectCartRejected,
  expectCartShows, expectHeaderCount, expectTargets, failQuote, hasQuantities, holdQuote, horizontalOverflow, isInside,
  openCart, productCart, quoteResponseWhere, recordQuotes, repriceProduct, requestLines, reservationWords, returnToTab,
  seedCartProduct, stepperCount, storedCart, storedQuantities, summaryRow, test, waitForHydration,
} from './cartSupport';
import { cartCheckout, expectCartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  copyText, expectTallTargets, hasFocusRing, openSearch, searchResponse, searchUi, settle, typeQuery, word,
} from './searchSupport';
import { lowerUuid, openStorefront, pageTitle, serverHtml, storefront, taka } from './storefrontSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * The guest cart (Ticket 23) on the four purchasing surfaces, the header link and `/cart` against the real jar,
 * PostgreSQL and the built Next server. Product names start with a `word()`; no Product id, name or request body is
 * written to a title or log.
 */
test.beforeEach(() => assertAwayFromDhakaMidnight());

async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

type Surfaces = { home: { id: string; name: string }; listed: { id: string; name: string };
  found: { id: string; name: string }; detail: { id: string; name: string }; categoryId: string; searchWord: string };

/** One Product per surface: a discounted home offer, a boxed category card, a search result and a Product page. */
async function seedSurfaces(admin: ApiActor): Promise<Surfaces> {
  await resetOffers(admin);
  const category = await createCategory(admin, `A11y ${token()}`);
  const home = await seedCartProduct(admin, category.id, `${word()} offer`, '50.00');
  await discountApi(admin).create(discountDraft('PRODUCT', home.id, { kind: 'PERCENTAGE', value: '10' }));
  const listed = await seedCartProduct(admin, category.id, `${word()} listed`, '1150.00', null,
    { saleUnit: 'Box of 50 strips' });
  const searchWord = word();
  const found = await seedCartProduct(admin, category.id, `${searchWord} found`, '40.00');
  const detail = await seedCartProduct(admin, category.id, `${word()} detail`, '20.00');
  return { home, listed, found, detail, categoryId: category.id, searchWord };
}

/** Opens each card surface and returns the card of its Product. */
function cardSurfaces(page: Page, s: Surfaces): [string, () => Promise<Locator>, string][] {
  return [
    ['home', async () => { await openStorefront(page, '/'); return homeOffers(page).card(s.home.name); }, s.home.name],
    ['category', async () => {
      await openStorefront(page, `/categories/${s.categoryId}`);
      return storefront(page).card(s.listed.name);
    }, s.listed.name],
    ['search', async () => {
      await openSearch(page, '/search');
      await searchFor(page, s.searchWord);
      return searchUi(page).card(s.found.name);
    }, s.found.name],
  ];
}

test('E2E-23-01 E2E-23-02 E2E-23-07 E2E-23-09 a guest adds on home, category, search and the Product page, /cart equals the API quote, and a reload keeps edits and removals',
  { tag: ['@t23', '@t23-T5', '@t23-T7', '@t23-ui', '@smoke', '@security', '@cross-14-23', '@cross-15-23', '@cross-16-23',
    '@cross-17-23', '@cross-18-23', '@cross-19-23', '@cross-23-25'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const category = await createCategory(admin, `Cart ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
    await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
    const upload = await uploadImage(api, admin, a.id, validPng(), { altText: `Front of ${a.name}` });
    expect(upload.status(), 'image upload').toBe(201);
    const imageId = (await upload.json() as { id: string }).id;
    const b = await seedCartProduct(admin, category.id, `${word()} Glucosense`, '1150.00', null,
      { saleUnit: 'Box of 50 strips' });
    const searchWord = word();
    const c = await seedCartProduct(admin, category.id, `${searchWord} Amoxil`, '135.00');
    // `d` is added on its own page. Its discount and name also put it on the home offers and in the search results.
    const d = await seedCartProduct(admin, category.id, `${searchWord} Napa`, '50.00');
    await discountApi(admin).create(discountDraft('PRODUCT', d.id, { kind: 'PERCENTAGE', value: '10' }));
    const accountCalls: string[] = [];
    page.on('request', (request) => {
      const path = request.url().startsWith(apiUrl) ? new URL(request.url()).pathname : '';
      if (/^\/api\/auth\/(register|login)$/.test(path)) accountCalls.push(path);
    });
    const ui = cartUi(page);

    await test.step('Add on a home offer, a category card and a search result', async () => {
      await openStorefront(page, '/');
      await expectHeaderCount(page, 0);
      await addFromCard(homeOffers(page).card(a.name), a.name);
      await expectHeaderCount(page, 1);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expectHeaderCount(page, 2);
      await openSearch(page, '/search');
      await searchFor(page, searchWord);
      await addFromCard(searchUi(page).card(c.name), c.name);
      await expectHeaderCount(page, 3);
    });

    await test.step('Add on the Product page; /cart equals the API quote and sends no credential', async () => {
      const started = Date.now();
      await openStorefront(page, `/products/${d.id}`);
      await expectHeaderCount(page, 3);
      await addFromProductPage(page, d.name, 3);
      await expect(productCart(page, d.name).message(cartCopy.added)).toBeVisible();
      await expect(productCart(page, d.name).viewCart).toHaveAttribute('href', '/cart');
      await expect(ui.headerLink.getByText(cartCopy.headerLink, { exact: true })).toBeVisible();
      await expectHeaderCount(page, 4);

      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1, [c.id]: 1, [d.id]: 3 });
      const stored = (await storedCart(page))!;
      expect(stored.v, 'every write is v2 (Ticket 24 E3)').toBe(2);
      expect(stored.mergeId, 'with the merge id of this selection (Ticket 24 E2)').toMatch(lowerUuid);
      expect(stored.lines).toEqual([
        { productId: a.id, quantity: 1, seenPrice: '27.00', name: a.name, saleUnit: 'Strip of 10 tablets' },
        { productId: b.id, quantity: 1, seenPrice: '1150.00', name: b.name, saleUnit: 'Box of 50 strips' },
        { productId: c.id, quantity: 1, seenPrice: '135.00', name: c.name, saleUnit: 'Strip of 10 tablets' },
        { productId: d.id, quantity: 3, seenPrice: '45.00', name: d.name, saleUnit: 'Strip of 10 tablets' },
      ]);

      const quote = await cartApi(api).quote(requestLines(stored));
      expect(quote.pricedOn).toBe(dhakaToday());
      expect(quote.summary).toEqual({ items: '1447.00', saving: '18.00', availableLines: 4, unavailableLines: 0 });
      const priced = quoteResponseWhere(page);
      await openCart(page);
      const response = await priced;
      expect(await response.json(), 'the page priced the same lines as the API quote').toEqual(quote);
      const headers = await response.request().allHeaders();
      expect(Object.keys(headers), 'the quote carries no credential').not.toContain('authorization');
      expect(Object.keys(headers), 'the quote carries no cookie').not.toContain('cookie');
      expect((await response.allHeaders())['set-cookie'], 'the quote sets no cookie').toBeUndefined();
      await expectCartShows(page, quote);
      // Ticket 25 (plan 7.1): Delivery is the fixed fee, Total = items + fee, and the Checkout link opens /checkout.
      await expectCartCheckout(page, quote.summary.items);
      await expect(ui.lineLink(a.name)).toHaveAttribute('href', `/products/${a.id}`);
      await expect(ui.lineImage(a.name)).toHaveAttribute('src', new RegExp(imageId));
      await expect(ui.lineImage(a.name)).toHaveAttribute('alt', `Front of ${a.name}`);
      await expect(page).toHaveTitle(pageTitle(cartCopy.title));
      await expectHeaderCount(page, 4);
      expect(await ui.main.innerText()).not.toMatch(reservationWords);
      await expectCartRejected(await cartApi(api).raw({ lines: [{ productId: d.id, quantity: 0 }] }));
      expect(Date.now() - started, 'the Product page to /cart smoke path stays under 30 s').toBeLessThan(30_000);
    });

    await test.step('the Product added on its page shows its stepper on home, category and search cards, also after a reload', async () => {
      const surfaces: [string, () => Promise<void>, () => ReturnType<typeof cardCart>][] = [
        ['home', async () => { await openStorefront(page, '/'); }, () => cardCart(homeOffers(page).card(d.name), d.name)],
        ['category', async () => { await openStorefront(page, `/categories/${category.id}`); },
          () => cardCart(storefront(page).card(d.name), d.name)],
        ['search', async () => { await openSearch(page, '/search'); await searchFor(page, searchWord); },
          () => cardCart(searchUi(page).card(d.name), d.name)],
      ];
      for (const [surface, open, controls] of surfaces) {
        await open();
        await expect.poll(controls().count, `${surface} card stepper`).toBe(3);
        await expect(controls().add, `${surface} card shows no Add`).toHaveCount(0);
        await page.reload();
        await expect.poll(controls().count, `${surface} card stepper after reload`).toBe(3);
        await expect(controls().add).toHaveCount(0);
      }
    });

    await test.step('quantity edits and a removal persist across reloads; a box of strips is priced per box', async () => {
      await openCart(page);
      await expect(ui.lines).toHaveCount(4);
      await page.reload();
      await expect(ui.lines).toHaveCount(4);
      await expectHeaderCount(page, 4);

      const two = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 1, [b.id]: 2, [c.id]: 1, [d.id]: 3 }));
      await ui.increase(b.name).click();
      expect((await two).status()).toBe(200);
      const boxes = await cartApi(api).quote([{ productId: b.id, quantity: 2 }]);
      expect([boxes.lines[0].lineTotal, boxes.lines[0].product!.saleUnit]).toEqual(['2300.00', 'Box of 50 strips']);
      await expect(ui.line(b.name)).toContainText(cartCopy.unitPrice('Box of 50 strips', taka('1150.00')));
      await expect(ui.line(b.name)).toContainText(taka('2300.00'));
      await expect.poll(() => ui.count(b.name), 'the quantity is shown as boxes, not strips').toBe(2);

      const three = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 1, [b.id]: 3, [c.id]: 1, [d.id]: 3 }));
      await ui.increase(b.name).click();
      await three;
      await expect.poll(() => ui.count(b.name)).toBe(3);
      await expect(ui.line(b.name)).toContainText(taka('3450.00'));
      await ui.remove(c.name).click();
      await expect(ui.line(c.name)).toHaveCount(0);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 3, [d.id]: 3 });

      await page.reload();
      await expect(ui.lines).toHaveCount(3);
      await expect.poll(() => ui.count(b.name)).toBe(3);
      await expect(ui.line(c.name)).toHaveCount(0);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '3612.00'));
      await expectHeaderCount(page, 3);
    });

    expect(accountCalls, 'no register or login request').toEqual([]);
    const cookieNames = (await page.context().cookies()).map((cookie) => cookie.name);
    expect(cookieNames.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
  });

test('E2E-23-09 R-4 an empty /cart sends no quote and its server HTML is noindex, and a separately opened tab starts empty',
  { tag: ['@t23', '@t23-T5', '@t23-T6', '@t23-ui', '@security', '@regression'] },
  async ({ browser, page, actors }) => {
    const ui = cartUi(page);
    await test.step('the server HTML shows loading with noindex, and an empty cart sends no quote', async () => {
      const server = await serverHtml(browser, '/cart');
      expect(server.status, 'server status of /cart').toBe(200);
      expect(server.title).toBe(pageTitle(cartCopy.title));
      expect(server.robots ?? '').toMatch(/noindex/);
      expect(server.robots ?? '').toMatch(/nofollow/);
      expect(server.mainText, 'the server renders loading, not empty').toContain(cartCopy.loading);
      expect(server.mainText).not.toContain(cartCopy.empty);

      // The fixture page is a fresh context (empty storage) watched by the hydration guard (V4).
      const quotes = recordQuotes(page);
      await page.clock.install();
      await openCart(page);
      await expect(ui.empty, 'hydrated before the clock is frozen').toBeVisible();
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      await page.clock.runFor(2000);
      await page.clock.resume();
      await expect(ui.startShopping).toHaveAttribute('href', '/');
      await ui.startShopping.click();
      await expect(page).toHaveURL(`${frontendUrl}/`);
      expect(quotes, 'an empty cart sends no quote').toHaveLength(0);
    });

    await test.step('a tab opened separately starts with an empty cart (D1), and no cart cookie exists', async () => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Leak ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} leak`, '30.00');
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p.name), p.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
      await openCart(page);
      await expect(ui.lines).toHaveCount(1);
      const other = await page.context().newPage();
      try {
        await openStorefront(other, '/');
        await expectHeaderCount(other, 0);
        expect(await storedCart(other)).toBeNull();
      } finally {
        await other.close();
      }
      const names = (await page.context().cookies()).map((cookie) => cookie.name);
      expect(names.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
    });
  });

test('E2E-23-03 E2E-23-04 E2E-23-10 returning to an open /cart shows a staff price change once and a deactivated Product as unavailable with only Remove',
  { tag: ['@chrome-only', '@t23', '@t23-T5', '@t23-ui', '@cross-14-23', '@cross-16-23'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Fresh ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
    await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
    const b = await seedCartProduct(admin, category.id, `${word()} other`, '135.00');
    const goes = await seedCartProduct(admin, category.id, `${word()} goes`, '1150.00', null,
      { saleUnit: 'Box of 50 strips' });
    const twin = await seedCartProduct(admin, category.id, `${word()} twin`, '1150.00', null,
      { saleUnit: 'Box of 50 strips', genericName: goes.genericName });
    const view = storefront(page);
    const ui = cartUi(page);

    await test.step('the open /cart shows the prices of the first quote', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      for (const product of [a, b, goes]) await addFromCard(view.card(product.name), product.name);
      await expect.poll(async () => (await storedCart(page))?.lines.map((line) => line.seenPrice))
        .toEqual(['27.00', '135.00', '1150.00']);
      const first = quoteResponseWhere(page);
      await openCart(page);
      await first;
      await expect(ui.line(a.name)).toContainText(taka('27.00'));
      await expectHeaderCount(page, 3);
      await page.evaluate(() => { (window as unknown as { __t23?: number }).__t23 = 1; });
    });

    await test.step('returning to the tab re-quotes without a reload: the new and old price, and the unavailable line', async () => {
      await repriceProduct(admin, a.id, '40.00', '45.00');
      await deactivateProduct(admin, goes.id);
      const quote = await cartApi(api).quote([{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 },
        { productId: goes.id, quantity: 1 }]);
      expect(quote.lines[0].price!.price).toBe('36.00');
      const requote = quoteResponseWhere(page);
      await returnToTab(page);
      expect((await requote).status(), 'a new quote after the tab is visible again').toBe(200);
      await expect(ui.notice(a.name, '36.00', '27.00')).toBeVisible();
      await expect(ui.line(a.name)).toContainText(taka('36.00'));
      await settle(page);
      expect(await page.evaluate(() => (window as unknown as { __t23?: number }).__t23 ?? null), 'no reload').toBe(1);
      expect(await stepperCount(ui.line(a.name))).toBe(1);
      await expectCartShows(page, quote);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.youSave, '4.00'));
      await expect(ui.notices).toHaveCount(1);

      await expect(ui.unavailable(goes.name)).toBeVisible();
      await expect(ui.line(goes.name)).toContainText('Box of 50 strips');
      await expect(ui.lineLink(goes.name), 'an unavailable name is not a link').toHaveCount(0);
      await expect(ui.line(goes.name).getByRole('button')).toHaveCount(1);
      await expect(ui.remove(goes.name)).toBeVisible();
      await expect(ui.line(goes.name)).not.toContainText('৳');
      await expect(ui.lines).toHaveCount(3);
      await expect(ui.line(twin.name), 'no substitute is offered').toHaveCount(0);
      await expect(ui.main).not.toContainText(twin.name);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '171.00'));
      await expectHeaderCount(page, 3);
    });

    await test.step('the notice stays for the visit and is gone after it is seen; Remove takes the unavailable line', async () => {
      const edited = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 1, [b.id]: 2, [goes.id]: 1 }));
      await ui.increase(b.name).click();
      expect((await edited).status()).toBe(200);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '306.00'));
      await expect(ui.notice(a.name, '36.00', '27.00'), 'the notice stays for the visit (D5)').toBeVisible();

      await expect.poll(async () => (await storedCart(page))?.lines.find((line) => line.productId === a.id)?.seenPrice)
        .toBe('36.00');
      await page.reload();
      await expect.poll(() => ui.count(a.name)).toBe(1);
      await expect(ui.line(a.name)).toContainText(taka('36.00'));
      await expect(ui.notices).toHaveCount(0);

      await ui.remove(goes.name).click();
      await expect(ui.line(goes.name)).toHaveCount(0);
      await expect(ui.lines).toHaveCount(2);
      await expectHeaderCount(page, 2);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 2 });
    });
  });

test('E2E-23-06 R-3 a failed quote keeps the lines without prices, and Try again by keyboard restores them',
  { tag: ['@chrome-only', '@t23', '@t23-T5', '@t23-ui', '@recovery', '@a11y'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Outage ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} slow`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} boxed`, '1150.00', null, { saleUnit: 'Box of 50 strips' });
    await openStorefront(page, `/products/${a.id}`);
    await addFromProductPage(page, a.name, 3);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 3 });
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(b.name), b.name);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 3, [b.id]: 1 });
    const quote = await cartApi(api).quote([{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }]);
    const ui = cartUi(page);

    await test.step('a slow quote shows loading and no price', async () => {
      const barrier = await holdQuote(page);
      try {
        await openCart(page);
        await barrier.held;
        await expect(ui.loading, 'the loading text while the quote is pending').toBeVisible();
        await expect(ui.main, 'no price before the quote').not.toContainText('৳');
      } finally {
        barrier.release();
      }
      await barrier.settled;
      await expectCartShows(page, quote);
      await expect(ui.busy).toHaveCount(0);
      await page.unroute(apiUrl + cartRoute);
    });

    await test.step('a failed quote is an alert that keeps the lines, names and quantities without any price', async () => {
      await failQuote(page, 1);
      await page.reload();
      await expect(ui.alert, 'the quote error').toBeVisible();
      await expect(ui.alert).toHaveText(copyText(cartCopy.quoteFailed));
      await expect(ui.lines).toHaveCount(2);
      for (const [name, quantity] of [[a.name, 3], [b.name, 1]] as const) {
        await expect(ui.line(name)).toBeVisible();
        await expect.poll(() => stepperCount(ui.line(name)), 'the stored quantity').toBe(quantity);
      }
      await expect(ui.line(a.name)).toContainText('Strip of 10 tablets');
      await expect(ui.line(b.name)).toContainText('Box of 50 strips');
      await expect(ui.main, 'prices and totals are hidden on error').not.toContainText('৳');
      await expect(ui.main).not.toContainText(taka(quote.summary.items));
      await expect(ui.tryAgain).toBeVisible();
    });

    await test.step('Try again by keyboard restores the prices and changes no quantity', async () => {
      await tabTo(page, ui.tryAgain);
      expect(await hasFocusRing(ui.tryAgain)).toBe(true);
      const retried = quoteResponseWhere(page);
      await page.keyboard.press('Enter');
      expect((await retried).status(), 'Try again sends a new quote').toBe(200);
      await expectCartShows(page, quote);
      await expect(ui.line(a.name)).toContainText(taka('90.00'));
      await expect(ui.alert).toHaveCount(0);
      expect(await storedQuantities(page), 'the failure changed no quantity').toEqual({ [a.id]: 3, [b.id]: 1 });
      await expectTallTargets([ui.main]);
      await expectTargets([ui.headerLink]);
    });
  });

test('E2E-23-09 Add, the steppers and Remove work by keyboard on every surface and focus moves to the next control',
  { tag: ['@t23', '@t23-T5', '@t23-T7', '@t23-ui', '@a11y'] },
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const s = await seedSurfaces(admin);

    await test.step('Add on each card; focus goes to Increase, and back to Add when − removes the line', async () => {
      for (const [surface, open, name] of cardSurfaces(page, s)) {
        const card = await open();
        const controls = cardCart(card, name);
        await expect(controls.add, `${surface}: the card has an Add button`).toBeVisible();
        await tabTo(page, controls.add);
        expect(await hasFocusRing(controls.add), `${surface}: Add shows the focus ring`).toBe(true);
        await page.keyboard.press('Enter');
        await expect(controls.increase, `${surface}: focus moves to Increase`).toBeFocused();
        expect(await hasFocusRing(controls.increase)).toBe(true);
        await expect.poll(controls.count).toBe(1);
        await expect(controls.live, `${surface}: the card announces the add`).toContainText('Added to cart');
        await expect(card.locator('[role="status"]'), `${surface}: the live region has no status role`).toHaveCount(0);
        await page.keyboard.press('Shift+Tab');
        await expect(controls.decrease).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(controls.add, `${surface}: − at 1 removes the line and returns focus to Add`).toBeFocused();
        await expect(controls.stepper).toHaveCount(0);
      }
      expect(await storedQuantities(page)).toEqual({});
    });

    await test.step('the Product page quantity and Add work by keyboard', async () => {
      await openStorefront(page, `/products/${s.detail.id}`);
      const form = productCart(page, s.detail.name);
      await waitForHydration(form.quantity);
      await tabTo(page, form.quantity);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('2');
      await tabTo(page, form.add);
      expect(await hasFocusRing(form.add)).toBe(true);
      await page.keyboard.press('Enter');
      await expect(form.message(cartCopy.added)).toBeVisible();
      await expect.poll(() => storedQuantities(page)).toEqual({ [s.detail.id]: 2 });
    });

    await test.step('on /cart the stepper works, and focus after Remove goes to the next, the previous, then the empty heading', async () => {
      await page.evaluate(() => sessionStorage.clear());
      const category = await createCategory(admin, `Focus ${token()}`);
      const products = [];
      for (const [index, label] of ['one', 'two', 'three'].entries()) {
        products.push(await seedCartProduct(admin, category.id, `${word()} ${label}`, `${10 + index}.00`));
      }
      const [one, two, three] = products;
      await openStorefront(page, `/categories/${category.id}`);
      for (const product of products) await addFromCard(storefront(page).card(product.name), product.name);
      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.lines).toHaveCount(3);

      const raised = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [one.id]: 2, [two.id]: 1, [three.id]: 1 }));
      await tabTo(page, ui.increase(one.name));
      await page.keyboard.press('Enter');
      await raised;
      await expect.poll(() => ui.count(one.name)).toBe(2);
      await expect.poll(() => storedQuantities(page)).toEqual({ [one.id]: 2, [two.id]: 1, [three.id]: 1 });

      await tabTo(page, ui.remove(two.name));
      expect(await hasFocusRing(ui.remove(two.name)), 'Remove shows the focus ring').toBe(true);
      await expectTargets([ui.remove(two.name)]);
      await page.keyboard.press('Enter');
      await expect(ui.line(two.name)).toHaveCount(0);
      await expect(ui.remove(three.name), 'the next line').toBeFocused();
      await page.keyboard.press('Space');
      await expect(ui.remove(one.name), 'else the previous line').toBeFocused();
      await page.keyboard.press('Enter');
      await expect(ui.empty, 'else the empty-state heading').toBeFocused();
      await expect(ui.startShopping).toBeVisible();
      await expect.poll(() => storedQuantities(page)).toEqual({});
    });
  });

test('R-3 card steppers fit 320 px with 44 px targets, /cart changes layout at 1280 px, the header keeps its Cart text, and a double-click on Add leaves 1',
  { tag: ['@t23', '@t23-T6', '@t23-T7', '@t23-ui', '@t24-ui', '@a11y', '@regression', '@cross-23-25'] },
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const s = await seedSurfaces(admin);
    const ui = cartUi(page);

    // First, so that a layout failure cannot hide it: the stepper centre under the pointer is the count, not a button.
    await test.step('a real double-click on Add leaves quantity 1', async () => {
      await openStorefront(page, `/categories/${s.categoryId}`);
      const controls = cardCart(storefront(page).card(s.listed.name), s.listed.name);
      await expect(controls.add).toBeVisible();
      await controls.add.dblclick();
      await expect.poll(controls.count).toBe(1);
      await settle(page);
      await expect.poll(() => storedQuantities(page)).toEqual({ [s.listed.id]: 1 });
      expect(await controls.count()).toBe(1);
      await page.evaluate(() => sessionStorage.clear());
    });

    await test.step('the header cart link always shows its "Cart" text and the Account navigation keeps its name', async () => {
      for (const [path, status] of [['/', 200], ['/cart', 200], [`/no-such-page-${word()}`, 404]] as const) {
        await openStorefront(page, path, status);
        await expectHeaderCount(page, 0);
        await expect(ui.headerLink.getByText(cartCopy.headerLink, { exact: true }), `${path}: visible Cart text`)
          .toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Account' }), `${path}: Account navigation`).toBeVisible();
        await tabTo(page, ui.headerLink);
        expect(await hasFocusRing(ui.headerLink), `${path}: the cart link shows the focus ring`).toBe(true);
        await expectTargets([ui.headerLink]);
      }
      // Never icon-only (E2E-17-14, plan §4.6): on a phone the "Cart" text must be laid out, not clipped to 1×1 px.
      await page.setViewportSize({ width: 320, height: 800 });
      await openStorefront(page, '/');
      const label = await ui.headerLink.getByText(cartCopy.headerLink, { exact: true }).boundingBox();
      expect(label?.width ?? 0, 'the Cart text is visible at 320 px').toBeGreaterThan(8);
    });

    await test.step('the card stepper fits a 320 px card with 44×44 targets on home, category and search', async () => {
      for (const [surface, open, name] of cardSurfaces(page, s)) {
        const card = await open();
        await addFromCard(card, name);
        const controls = cardCart(card, name);
        expect(await horizontalOverflow(page), `${surface}: no horizontal scroll at 320 px`).toBeLessThanOrEqual(0);
        expect(await isInside(controls.stepper, card), `${surface}: the stepper stays inside its card`).toBe(true);
        await expectTargets([controls.decrease, controls.increase]);
      }
    });

    await test.step('/cart puts the summary below the lines at 320 px and beside them at 1280 px', async () => {
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await openCart(page);
        await expect(ui.summary).toContainText(cartCopy.items);
        const last = await ui.lines.last().boundingBox();
        const summary = await ui.summary.boundingBox();
        expect(last && summary, 'measurable lines and summary').toBeTruthy();
        if (width === 320) {
          expect(summary!.y, 'the summary is below the lines').toBeGreaterThanOrEqual(last!.y + last!.height - 1);
          expect(await horizontalOverflow(page), 'no horizontal scroll at 320 px').toBeLessThanOrEqual(0);
        } else {
          expect(summary!.x, 'the summary is beside the lines').toBeGreaterThanOrEqual(last!.x + last!.width - 1);
        }
        await expectTallTargets([ui.main]);
        await expectTargets([ui.remove(s.home.name), ui.decrease(s.listed.name), ui.increase(s.listed.name)]);
        // Ticket 25 (plan 7.1): the Checkout link is a 44 px target, reachable by Tab, with the amber focus ring.
        const checkout = cartCheckout(page).checkout;
        await expectTargets([checkout]);
        await tabTo(page, checkout);
        expect(await hasFocusRing(checkout), 'amber focus ring on Checkout').toBe(true);
      }
    });

    await test.step('the guest "Sign in" link is a 44 px keyboard target that fits at 320 px, and an empty cart has none', async () => {
      await page.setViewportSize({ width: 320, height: 800 });
      await openCart(page);
      const more = accountCartUi(page);
      await expect(more.signInToSave).toBeVisible();
      await tabTo(page, more.signInLink);
      expect(await hasFocusRing(more.signInLink)).toBe(true);
      await expectTallTargets([ui.main]);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL('/sign-in');

      // An empty guest cart has nothing to save, so it shows no prompt.
      await page.evaluate(() => sessionStorage.clear());
      await openCart(page);
      await expect(ui.empty).toBeVisible();
      await expect(more.signInToSave).toHaveCount(0);
    });
  });
