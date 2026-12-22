import {
  ApiActor, createCategory, createProduct, expect, findCategory, medicineDraft, priceProduct, test, token, updateCategory,
  updateProduct,
} from './catalogSupport';
import { dhakaTomorrow, discountApi, discountDraft, publicPrice } from './discountSupport';
import {
  backdateDiscount, cardFacts, discountedProducts, expectOffers, homeOffers, offerProduct, offersRead, resetOffers,
  type CardFacts,
} from './homeOffersSupport';
import {
  aboutRows, expectPublicJson, expectPublicNotFound, firstCategories, openStorefront, publicCatalog, seedCategory, serverHtml,
  storefront,
} from './storefrontSupport';
import { watchPage } from './support';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 18 T5 page specs (E2E-18-05…12): the homepage Offers section on the built Next server against the real jar and
 * PostgreSQL. Every test starts from zero active Discounts, proves the section present before any absence check, and
 * fails until the section exists.
 */
const t5 = (cross: string[] = []) => ({ tag: ['@t18', '@t18-T5', '@t18-ui', ...cross] });

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try { await resetOffers(await ApiActor.open(http, 'admin')); } finally { await http.dispose(); }
});

/** The card facts of an image-less Paracetamol strip (the `offerProduct` defaults). */
function strip(product: { id: string; name: string }, price: string, was: string, badge: string,
               mrp: string | null = null): CardFacts {
  return { name: product.name, href: `/products/${product.id}`, generic: 'Paracetamol', unit: 'Strip of 10 tablets', price,
    was, badge, mrp };
}

test('E2E-18-05 a Product Discount shows the same card on home, the category page and the Product page',
  t5(['@cross-16-18', '@cross-17-18']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Offers ${mark}`);
    const napa = await offerProduct(admin, category.id, `Offer ${mark} Napa`, '150.00', '160.00');
    await discountApi(admin).create(discountDraft('PRODUCT', napa.id, { kind: 'PERCENTAGE', value: '10' }));
    const flat = await offerProduct(admin, category.id, `Offer ${mark} Flat`, '80.00');
    await discountApi(admin).create(discountDraft('PRODUCT', flat.id, { kind: 'FLAT', value: '20.00' }));
    const flatFacts = strip(flat, '৳60.00', '৳80.00', '৳20.00 OFF');
    const napaFacts = strip(napa, '৳135.00', '৳150.00', '10% OFF', 'MRP ৳160.00');

    await openStorefront(page, '/');
    await expect(offers.section).toBeVisible();
    await expect(offers.heading).toBeVisible();
    await expectOffers(page, [flatFacts, napaFacts]);
    expect((await discountedProducts(api)).map((card) => [card.id, card.price.price]))
      .toEqual([[flat.id, '60.00'], [napa.id, '135.00']]);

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
    await offers.card(flat.name).getByRole('link', { name: flat.name, exact: true }).click();
    await expect(page).toHaveURL(`/products/${flat.id}`);
    await expect(view.heading).toHaveText(flat.name);
    await expect(view.price.first()).toHaveText('৳60.00');

    await openStorefront(page, '/');
    expect((await page.reload())?.status()).toBe(200);
    await expectOffers(page, [flatFacts, napaFacts]);
  });

test('E2E-18-06 a Category Discount lists that Category\'s Products, server-rendered, with no curated row',
  t5(['@cross-16-18', '@cross-17-18']), async ({ actors, page, browser }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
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
    // Ticket 49: a Most Sold row may follow Offers (other specs' Orders), so the Offers cards are read inside `#offers`.
    expect(html.offerCardNames).toEqual([aa.name, ab.name]);
    expect(html.mainText).toContain('৳90.00');
    expect(html.mainText).toContain('25% OFF');

    await expect(offers.section.getByRole('link', { name: 'See all', exact: true })).toHaveCount(0);
    await expect(view.seeAll).toHaveCount(1);
    // Ticket 49 adds one Most Sold row, after Offers, whenever the shared schema holds a ranking: no other promotional row.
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

test('E2E-18-07 exactly five cards, biggest saving first; the sixth moves in when one ends', t5(['@cross-16-18']),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Cap ${mark}`);
    const offer = async (letter: string, sellingPrice: string, kind: 'PERCENTAGE' | 'FLAT', value: string) => {
      const product = await offerProduct(admin, category.id, `Cap ${mark} ${letter}`, sellingPrice);
      return { product, discount: await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind, value })) };
    };
    // Created smallest share first, so a cut to five by creation order or by name (both A–E) fails before sorting.
    const { product: a } = await offer('A', '90.00', 'PERCENTAGE', '10');
    const { product: b } = await offer('B', '300.00', 'FLAT', '45.00');
    const { product: c } = await offer('C', '120.00', 'PERCENTAGE', '20');
    const { product: d } = await offer('D', '80.00', 'FLAT', '20.00');
    const { product: e } = await offer('E', '150.00', 'PERCENTAGE', '30');
    const { product: f } = await offer('F', '100.00', 'FLAT', '40.00');
    const { product: g, discount: gDiscount } = await offer('G', '200.00', 'PERCENTAGE', '50');

    expect((await discountedProducts(api)).map((card) => card.id)).toEqual([g.id, f.id, e.id, d.id, c.id]);
    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(5);
    await expect(offers.nameLinks).toHaveText([g.name, f.name, e.name, d.name, c.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳100.00', '৳60.00', '৳105.00', '৳60.00', '৳96.00']);
    await expect(offers.cards.locator('.badge-sale')).toHaveText(['50% OFF', '৳40.00 OFF', '30% OFF', '৳20.00 OFF', '20% OFF']);
    await expect(offers.card(b.name)).toHaveCount(0);
    await expect(offers.card(a.name)).toHaveCount(0);

    await discountApi(admin).end(gDiscount);
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.nameLinks).toHaveText([f.name, e.name, d.name, c.name, b.name]);
    await expect(offers.card(b.name).locator('.price')).toHaveText('৳255.00');
    await expect(offers.card(g.name)).toHaveCount(0);
  });

test('E2E-18-08 inactive, unpriced, future, expired, ended and non-applying Discounts show no card',
  t5(['@cross-16-18', '@cross-17-18']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Excl ${mark}`);
    const small = await createCategory(admin, `Excl ${mark} small`);
    const half = (id: string, overrides: Parameters<typeof discountDraft>[2] = {}) =>
      discountApi(admin).create(discountDraft('PRODUCT', id, { value: '50', ...overrides }));
    const anchor = await offerProduct(admin, category.id, `Excl ${mark} anchor`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', anchor.id, { value: '10' }));
    const ended = await offerProduct(admin, category.id, `Excl ${mark} ended`, '100.00');
    const endedDiscount = await half(ended.id);
    const expired = await offerProduct(admin, category.id, `Excl ${mark} expired`, '100.00');
    const expiredDiscount = await half(expired.id);
    const inactive = await offerProduct(admin, category.id, `Excl ${mark} inactive`, '100.00');
    await half(inactive.id);
    const future = await offerProduct(admin, category.id, `Excl ${mark} future`, '100.00');
    await half(future.id, { startsOn: dhakaTomorrow() });
    // An unpriced Product is always inactive too (ProductRules: active implies priced), so this card's absence cannot
    // tell the price filter from the active filter; the null-price exclusion is owned by the backend tests (R1-03).
    const unpriced = await createProduct(admin, medicineDraft(category.id, { name: `Excl ${mark} unpriced` }));
    await half(unpriced.id);
    const tiny = await offerProduct(admin, small.id, `Excl ${mark} tiny`, '40.00');
    await discountApi(admin).create(discountDraft('CATEGORY', small.id, { kind: 'FLAT', value: '50.00' }));

    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([ended.name, expired.name, inactive.name, anchor.name]);
    for (const absent of [future, unpriced, tiny]) await expect(offers.card(absent.name)).toHaveCount(0);

    await discountApi(admin).end(endedDiscount);
    backdateDiscount(expiredDiscount);
    await updateProduct(admin, inactive, { active: false });
    expect((await page.reload())?.status()).toBe(200);
    await expectOffers(page, [strip(anchor, '৳90.00', '৳100.00', '10% OFF')]);
    expect((await discountedProducts(api)).map((card) => card.id)).toEqual([anchor.id]);
    for (const product of [ended, expired, future, tiny]) expect((await publicPrice(api, product.id)).discount).toBeNull();
    for (const product of [inactive, unpriced]) await expectPublicNotFound(await api.get(`/api/products/${product.id}/price`));
  });

test('E2E-18-09 with no offers the section is gone and category browsing still works', t5(['@cross-17-18']),
  async ({ actors, api, page, browser }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Empty ${mark}`);
    const only = await offerProduct(admin, category.id, `Empty ${mark} only`, '100.00');
    const discount = await discountApi(admin).create(discountDraft('PRODUCT', only.id));

    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(1);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');

    await discountApi(admin).end(discount);
    expect(await expectPublicJson(await offersRead(api))).toEqual({ items: [] });
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.section).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Offers', exact: true })).toHaveCount(0);
    // The shared schema may hold a Most Sold ranking (Ticket 49), whose cards are articles too: only Offers cards are counted.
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
  });

test('E2E-18-10 ending, changing and adding Discounts updates cards, prices and order on reload', t5(['@cross-16-18']),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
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

test('E2E-18-11 moving, re-pricing, deactivating and reactivating a Product updates the cards on reload',
  t5(['@cross-16-18', '@cross-17-18']), async ({ actors, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const deal = await createCategory(admin, `Deal ${mark}`);
    const plain = await createCategory(admin, `NoDeal ${mark}`);
    await discountApi(admin).create(discountDraft('CATEGORY', deal.id, { kind: 'PERCENTAGE', value: '20' }));
    const stay = await offerProduct(admin, deal.id, `Stay ${mark}`, '100.00');
    let move = await offerProduct(admin, plain.id, `Move ${mark}`, '100.00');
    const reloadHome = async () => expect((await page.reload())?.status()).toBe(200);

    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([stay.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳80.00']);

    move = await updateProduct(admin, move, { categoryId: deal.id });
    await reloadHome();
    await expect(offers.nameLinks).toHaveText([move.name, stay.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳80.00', '৳80.00']);

    move = await priceProduct(admin, move, '250.00');
    await reloadHome();
    await expect(offers.nameLinks).toHaveText([move.name, stay.name]);
    await expect(offers.card(move.name).locator('.price')).toHaveText('৳200.00');
    await expect(offers.card(move.name).locator('s.price-was')).toContainText('৳250.00');
    await expect(offers.card(move.name).locator('.badge-sale')).toHaveText('20% OFF');

    move = await updateProduct(admin, move, { active: false });
    await reloadHome();
    await expect(offers.nameLinks).toHaveText([stay.name]);
    await openStorefront(page, `/products/${move.id}`, 404);
    await openStorefront(page, '/');

    move = await updateProduct(admin, move, { active: true });
    await reloadHome();
    await expect(offers.nameLinks).toHaveText([move.name, stay.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳200.00', '৳80.00']);

    move = await updateProduct(admin, move, { categoryId: plain.id });
    await reloadHome();
    await expect(offers.nameLinks).toHaveText([stay.name]);
    await openStorefront(page, `/products/${move.id}`);
    await expect(view.price.first()).toHaveText('৳250.00');
    await expect(view.badge).toHaveCount(0);
  });

test('E2E-18-12 the browser never calls the offers route; the list comes in the server HTML', t5(),
  async ({ actors, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Server ${mark}`);
    const only = await offerProduct(admin, category.id, `Server ${mark} only`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', only.id));
    const signedOutLoad = ['200 GET /api/auth/csrf', '204 POST /api/auth/refresh'];

    const watch = watchPage(page);
    const offersCalls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/discounted-products')) offersCalls.push(request.url());
    });
    await openStorefront(page, '/');
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
    await expect(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Sign in' })).toBeVisible();
    await watch.expectSeen({ consoleErrors: [], responses: signedOutLoad });
    expect(offersCalls).toEqual([]);

    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳90.00');
    await watch.expectSeen({ consoleErrors: [], responses: signedOutLoad });
    expect(offersCalls).toEqual([]);
  });
