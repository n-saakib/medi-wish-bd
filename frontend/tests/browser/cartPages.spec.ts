import type { Page } from '@playwright/test';
import { sessionTables } from './catalogImportSupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import {
  addFromCard, addFromProductPage, cardCart, cartApi, cartCopy, cartUi, deactivateProduct, expectCartShows,
  expectHeaderCount, hasQuantities, maxLines, openCart, productCart, quoteResponseWhere, recordQuotes, repriceProduct,
  requestLines, reservationWords, returnToTab, seedCartProduct, stepperCount, storedCart, storedLine, storedQuantities,
  summaryRow, writeStoredCart, type StoredCart, test, waitForHydration,
} from './cartSupport';
import { expectCartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import { openSearch, searchResponse, searchUi, seedSearchCatalog, settle, typeQuery, word } from './searchSupport';
import { lowerUuid, openStorefront, pageTitle, publicCatalog, serverHtml, storefront, taka } from './storefrontSupport';
import { apiUrl, frontendUrl, tableFingerprints } from './testApi';

/**
 * Ticket 23 T5 page specs (E2E-23-01…04, 07…10): the guest cart on the four purchasing surfaces, the header link and
 * `/cart` against the real jar, PostgreSQL and the built Next server. Product names start with a `word()`; no Product
 * id, name or request body is written to a title or log. Written test-first: before the feature each test fails on a
 * missing Add button, header cart link or `/cart` route.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t23', '@t23-T5', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

/** Types `text` into the header box and waits for its search response. */
async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

/** The stored cart, asserted present. */
async function cartOf(page: Page): Promise<StoredCart> {
  const cart = await storedCart(page);
  expect(cart, 'a stored cart').not.toBeNull();
  return cart!;
}

test.describe('E2E-23-01 one cart action on every purchasing surface', () => {
  test('E2E-23-01 Add on a home offer, a category card, a search result and the Product page; /cart equals the API quote',
    t5('@t23-ui', '@cross-17-23', '@cross-18-23', '@cross-19-23', '@cross-16-23', '@cross-15-23', '@cross-23-25'),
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
      const d = await seedCartProduct(admin, category.id, `${word()} Napa`, '12.00');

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

      await openStorefront(page, `/products/${d.id}`);
      await addFromProductPage(page, d.name, 2);
      await expect(productCart(page, d.name).message(cartCopy.added)).toBeVisible();
      await expect(productCart(page, d.name).viewCart).toHaveAttribute('href', '/cart');
      await expectHeaderCount(page, 4);

      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1, [c.id]: 1, [d.id]: 2 });
      const stored = await cartOf(page);
      expect(stored.v, 'every write is v2 (Ticket 24 E3)').toBe(2);
      expect(stored.mergeId, 'with the merge id of this selection (Ticket 24 E2)').toMatch(lowerUuid);
      expect(stored.lines).toEqual([
        { productId: a.id, quantity: 1, seenPrice: '27.00', name: a.name, saleUnit: 'Strip of 10 tablets' },
        { productId: b.id, quantity: 1, seenPrice: '1150.00', name: b.name, saleUnit: 'Box of 50 strips' },
        { productId: c.id, quantity: 1, seenPrice: '135.00', name: c.name, saleUnit: 'Strip of 10 tablets' },
        { productId: d.id, quantity: 2, seenPrice: '12.00', name: d.name, saleUnit: 'Strip of 10 tablets' },
      ]);

      const quote = await cartApi(api).quote(requestLines(stored));
      expect(quote.pricedOn).toBe(dhakaToday());
      expect(quote.summary).toEqual({ items: '1336.00', saving: '3.00', availableLines: 4, unavailableLines: 0 });
      const priced = quoteResponseWhere(page);
      await openCart(page);
      expect(await (await priced).json(), 'the page priced the same lines as the API quote').toEqual(quote);
      await expectCartShows(page, quote);
      // Ticket 25 (plan 7.1): Delivery is the fixed fee, Total = items + fee, and the Checkout link opens /checkout.
      await expectCartCheckout(page, quote.summary.items);
      const ui = cartUi(page);
      await expect(ui.lineLink(a.name)).toHaveAttribute('href', `/products/${a.id}`);
      await expect(ui.lineImage(a.name)).toHaveAttribute('src', new RegExp(imageId));
      await expect(ui.lineImage(a.name)).toHaveAttribute('alt', `Front of ${a.name}`);
      await expect(page).toHaveTitle(pageTitle(cartCopy.title));
      await expectHeaderCount(page, 4);
    });
});

test.describe('E2E-23-02 refresh persistence', () => {
  test('E2E-23-02 a reload keeps the cart; quantity edits and removal persist across reloads', t5('@t23-ui'),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Keep ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} keep`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} edit`, '1150.00', null, { saleUnit: 'Box of 50 strips' });
      const c = await seedCartProduct(admin, category.id, `${word()} drop`, '135.00');
      const view = storefront(page);
      await openStorefront(page, `/categories/${category.id}`);
      for (const product of [a, b, c]) await addFromCard(view.card(product.name), product.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1, [c.id]: 1 });

      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.lines).toHaveCount(3);
      await page.reload();
      await expect(ui.lines).toHaveCount(3);
      await expectHeaderCount(page, 3);

      const twice = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 1, [b.id]: 3, [c.id]: 1 }));
      await ui.increase(b.name).click();
      await ui.increase(b.name).click();
      await twice;
      await expect.poll(() => ui.count(b.name)).toBe(3);
      await expect(ui.line(b.name)).toContainText(taka('3450.00'));
      await ui.remove(c.name).click();
      await expect(ui.line(c.name)).toHaveCount(0);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 3 });

      await page.reload();
      await expect(ui.lines).toHaveCount(2);
      await expect.poll(() => ui.count(b.name)).toBe(3);
      await expect(ui.line(c.name)).toHaveCount(0);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '3480.00'));
      await expectHeaderCount(page, 2);
    });
});

test.describe('E2E-23-03 price change notice', () => {
  test('E2E-23-03 a staff price change shows the new and old price, stays for the visit and is gone after it is seen',
    t5('@t23-ui', '@cross-14-23', '@cross-16-23'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Notice ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
      await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
      const b = await seedCartProduct(admin, category.id, `${word()} other`, '135.00');
      const view = storefront(page);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(view.card(a.name), a.name);
      await addFromCard(view.card(b.name), b.name);
      await expect.poll(async () => (await storedCart(page))?.lines.map((line) => line.seenPrice)).toEqual(['27.00', '135.00']);

      await repriceProduct(admin, a.id, '40.00', '45.00');
      const quote = await cartApi(api).quote([{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }]);
      expect(quote.lines[0].price!.price).toBe('36.00');
      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.notice(a.name, '36.00', '27.00')).toBeVisible();
      await expectCartShows(page, quote);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.youSave, '4.00'));
      await expect(ui.notices).toHaveCount(1);

      const edited = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 1, [b.id]: 2 }));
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
    });
});

test.describe('E2E-23-04 unavailable Product', () => {
  test('E2E-23-04 a deactivated Product keeps its name and Sale Unit, offers only Remove and is never substituted',
    t5('@t23-ui', '@cross-14-23'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Gone ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} stays`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} goes`, '1150.00', null, { saleUnit: 'Box of 50 strips' });
      const twin = await seedCartProduct(admin, category.id, `${word()} twin`, '1150.00', null,
        { saleUnit: 'Box of 50 strips', genericName: b.genericName });
      const view = storefront(page);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(view.card(a.name), a.name);
      await addFromCard(view.card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });

      await deactivateProduct(admin, b.id);
      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.unavailable(b.name)).toBeVisible();
      await expect(ui.line(b.name)).toContainText('Box of 50 strips');
      await expect(ui.lineLink(b.name), 'an unavailable name is not a link').toHaveCount(0);
      await expect(ui.line(b.name).getByRole('button')).toHaveCount(1);
      await expect(ui.remove(b.name)).toBeVisible();
      await expect(ui.line(b.name)).not.toContainText('৳');
      await expect(ui.lines).toHaveCount(2);
      await expect(ui.line(twin.name), 'no substitute is offered').toHaveCount(0);
      await expect(ui.main).not.toContainText(twin.name);
      await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '30.00'));
      await expectHeaderCount(page, 2);

      await ui.remove(b.name).click();
      await expect(ui.line(b.name)).toHaveCount(0);
      await expect(ui.lines).toHaveCount(1);
      await expectHeaderCount(page, 1);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1 });
    });
});

test.describe('E2E-23-07 no account and no reservation', () => {
  test('E2E-23-07 the guest journey creates no account, changes no row, sends no credential and never mentions stock',
    t5('@t23-ui', '@security'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Guest ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} guest`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} page`, '135.00');
      const accountCalls: string[] = [];
      page.on('request', (request) => {
        const path = request.url().startsWith(apiUrl) ? new URL(request.url()).pathname : '';
        if (/^\/api\/auth\/(register|login)$/.test(path)) accountCalls.push(path);
      });
      // Session tables are excluded (plan E2E-23-07); `users` stays fingerprinted, so a created account fails too.
      const before = tableFingerprints(sessionTables);

      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await openStorefront(page, `/products/${b.id}`);
      await addFromProductPage(page, b.name, 1);
      await expect(productCart(page, b.name).message(cartCopy.added)).toBeVisible();
      const priced = quoteResponseWhere(page);
      await openCart(page);
      const response = await priced;
      expect(response.status()).toBe(200);
      const headers = await response.request().allHeaders();
      expect(Object.keys(headers), 'the quote carries no credential').not.toContain('authorization');
      expect(Object.keys(headers), 'the quote carries no cookie').not.toContain('cookie');
      expect((await response.allHeaders())['set-cookie'], 'the quote sets no cookie').toBeUndefined();
      await expect(cartUi(page).lines).toHaveCount(2);
      expect(await cartUi(page).main.innerText()).not.toMatch(reservationWords);

      expect(accountCalls, 'no register or login request').toEqual([]);
      expect(tableFingerprints(sessionTables), 'the guest journey changed no table').toEqual(before);
      const cookieNames = (await page.context().cookies()).map((cookie) => cookie.name);
      expect(cookieNames.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
    });
});

test.describe('E2E-23-08 bounded quantities and lines', () => {
  test('E2E-23-08 the Product page caps a line at 99 Sale Units and refuses quantities outside 1–99', t5('@t23-ui'),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Cap ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} cap`, '10.00', null, { saleUnit: 'Strip of 10 tablets' });
      const form = productCart(page, p.name);
      await openStorefront(page, `/products/${p.id}`);
      for (const invalid of ['0', '100']) {
        await addFromProductPage(page, p.name, Number(invalid));
        await expect(form.message(cartCopy.quantityInvalid)).toBeVisible();
        expect(await storedQuantities(page), `nothing stored for quantity ${invalid}`).toEqual({});
        await page.reload();
        await expect(form.message(cartCopy.quantityInvalid), 'the message is gone after a reload').toHaveCount(0);
      }
      expect(await storedQuantities(page), 'nothing stored for an invalid quantity').toEqual({});

      await waitForHydration(form.quantity);
      await form.quantity.fill('99');
      await expect(form.increase, 'the form + is disabled at 99').toBeDisabled();
      await form.add.click();
      await expect(form.message(cartCopy.added)).toBeVisible();
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 99 });
      await addFromProductPage(page, p.name, 1);
      await expect(form.message(cartCopy.capped('Strip of 10 tablets'))).toBeVisible();
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 99 });

      await openStorefront(page, `/categories/${category.id}`);
      const card = cardCart(storefront(page).card(p.name), p.name);
      await expect.poll(card.count).toBe(99);
      await expect(card.increase).toBeDisabled();
      const ui = cartUi(page);
      await openCart(page);
      await expect.poll(() => ui.count(p.name)).toBe(99);
      await expect(ui.increase(p.name)).toBeDisabled();
      await expect(ui.line(p.name)).toContainText(taka('990.00'));
    });

  test('E2E-23-08 a 51st Product is refused on its card and its Product page; /cart prices all 50 lines', t5('@t23-ui'),
    async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Full ${token()}`);
      expect(seedSearchCatalog(category.id, word(), 51)).toBe(51);
      const catalog = publicCatalog(api);
      const cards = [
        ...(await catalog.categoryPage(category.id, 0)).items,
        ...(await catalog.categoryPage(category.id, 1)).items,
        ...(await catalog.categoryPage(category.id, 2)).items,
      ];
      expect(cards).toHaveLength(51);
      const kept = cards.slice(0, maxLines);
      const extra = cards[maxLines];

      await openStorefront(page, '/');
      await writeStoredCart(page, { v: 1, lines: kept.map((card) => storedLine(card)) });
      await page.reload();
      await expectHeaderCount(page, 50);

      await openStorefront(page, `/categories/${category.id}?page=3`);
      const card = storefront(page).card(extra.name);
      const controls = cardCart(card, extra.name);
      await expect(controls.add).toBeVisible();
      await controls.add.click();
      await expect(controls.full).toBeVisible();
      await expect(controls.live).toContainText(cartCopy.full);
      await expect(controls.add, 'the card stays Add').toBeVisible();
      await expect(controls.stepper).toHaveCount(0);
      expect(Object.keys(await storedQuantities(page))).toHaveLength(50);

      await openStorefront(page, `/products/${extra.id}`);
      await addFromProductPage(page, extra.name, 1);
      await expect(productCart(page, extra.name).message(cartCopy.full)).toBeVisible();
      const stored = await storedQuantities(page);
      expect(Object.keys(stored)).toHaveLength(50);
      expect(stored[extra.id]).toBeUndefined();

      const quote = await cartApi(api).quote(kept.map((item) => ({ productId: item.id, quantity: 1 })));
      expect(quote.summary.availableLines).toBe(50);
      const priced = quoteResponseWhere(page, (lines) => lines.length === 50);
      await openCart(page);
      expect((await priced).status(), 'a 50-line quote is read').toBe(200);
      await expect(cartUi(page).lines).toHaveCount(50);
      await expect(cartUi(page).summary).toHaveText(summaryRow(cartCopy.items, quote.summary.items));
      await expect(cartUi(page).alert).toHaveCount(0);
    });
});

test.describe('E2E-23-09 card state and the empty cart', () => {
  test('E2E-23-09 a Product added on its page shows the stepper with its quantity on home, category and search cards',
    t5('@t23-ui', '@cross-18-23', '@cross-19-23'), async ({ page, actors }) => {
      const admin = await actors('admin');
      await resetOffers(admin);
      const category = await createCategory(admin, `State ${token()}`);
      const w = word();
      const p = await seedCartProduct(admin, category.id, `${w} state`, '50.00');
      await discountApi(admin).create(discountDraft('PRODUCT', p.id, { kind: 'PERCENTAGE', value: '10' }));

      await openStorefront(page, `/products/${p.id}`);
      await addFromProductPage(page, p.name, 3);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 3 });

      const surfaces: [string, () => Promise<void>, () => ReturnType<typeof cardCart>][] = [
        ['home', async () => { await openStorefront(page, '/'); }, () => cardCart(homeOffers(page).card(p.name), p.name)],
        ['category', async () => { await openStorefront(page, `/categories/${category.id}`); },
          () => cardCart(storefront(page).card(p.name), p.name)],
        ['search', async () => { await openSearch(page, '/search'); await searchFor(page, w); },
          () => cardCart(searchUi(page).card(p.name), p.name)],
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

  test('E2E-23-09 an empty cart shows the empty state and sends no quote; the server HTML shows loading and noindex',
    t5('@t23-ui'), async ({ browser, page }) => {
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
      const ui = cartUi(page);
      await expect(ui.empty, 'hydrated before the clock is frozen').toBeVisible();
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      await page.clock.runFor(2000);
      await page.clock.resume();
      await expect(ui.startShopping).toHaveAttribute('href', '/');
      await ui.startShopping.click();
      await expect(page).toHaveURL(`${frontendUrl}/`);
      expect(quotes, 'an empty cart sends no quote').toHaveLength(0);
    });

  test('E2E-23-09 the /cart stepper and Remove work by keyboard', t5('@t23-ui'), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Keys ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} first`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} second`, '40.00');
    const view = storefront(page);
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(view.card(a.name), a.name);
    await addFromCard(view.card(b.name), b.name);
    const ui = cartUi(page);
    await openCart(page);
    await expect(ui.lines).toHaveCount(2);

    const raised = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 2, [b.id]: 1 }));
    await tabTo(page, ui.increase(a.name));
    await page.keyboard.press('Enter');
    await raised;
    await expect.poll(() => ui.count(a.name)).toBe(2);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [b.id]: 1 });

    await tabTo(page, ui.remove(a.name));
    await page.keyboard.press('Enter');
    await expect(ui.line(a.name)).toHaveCount(0);
    await expect(ui.remove(b.name), 'focus moves to the next Remove').toBeFocused();
    await page.keyboard.press('Space');
    await expect(ui.empty).toBeVisible();
    await expect(ui.empty, 'focus moves to the empty-state heading').toBeFocused();
    await expect.poll(() => storedQuantities(page)).toEqual({});
  });
});

test.describe('E2E-23-10 freshness while /cart is open', () => {
  test('E2E-23-10 returning to the tab re-quotes and shows a staff price change without a reload',
    t5('@t23-ui', '@cross-14-23'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Fresh ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} fresh`, '50.00');
      await openStorefront(page, `/products/${p.id}`);
      await addFromProductPage(page, p.name, 1);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });

      const first = quoteResponseWhere(page);
      const ui = cartUi(page);
      await openCart(page);
      await first;
      await expect(ui.line(p.name)).toContainText(taka('50.00'));
      await page.evaluate(() => { (window as unknown as { __t23?: number }).__t23 = 1; });

      await repriceProduct(admin, p.id, '60.00');
      const requote = quoteResponseWhere(page);
      await returnToTab(page);
      expect((await requote).status(), 'a new quote after the tab is visible again').toBe(200);
      await expect(ui.notice(p.name, '60.00', '50.00')).toBeVisible();
      await expect(ui.line(p.name)).toContainText(taka('60.00'));
      await settle(page);
      expect(await page.evaluate(() => (window as unknown as { __t23?: number }).__t23 ?? null), 'no reload').toBe(1);
      expect(await stepperCount(ui.line(p.name))).toBe(1);
    });
});
