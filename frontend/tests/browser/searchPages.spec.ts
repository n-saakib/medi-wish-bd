import type { APIRequestContext, Page } from '@playwright/test';
import {
  ApiActor, createCategory, expect, test, token, type Category, type Product,
} from './catalogSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft } from './discountSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  copyText, defaultSearch, expectExactPath, failSearch, holdSearch, openSearch, recordSearches, searchApi, searchCopy,
  searchResponse, searchResponseWhere, searchRoute, searchUi, seedSearchProduct, selectedLabel, settle, storedSearch, suggestionPattern,
  typeQuery, word,
} from './searchSupport';
import { pageTitle, seedCategory, taka } from './storefrontSupport';
import { register, syntheticCustomer } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 19 T5 page specs (E2E-19-08…16): the header search box and the `/search` page against the real jar and Next.
 * Every query is a `word()` (E2E plan §2) and never appears in a title. Each test asserts the header box is visible
 * before it asks the API for expected values.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t19', '@t19-T5', '@t19-ui', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

/** Types `text` into the header box and waits for the search response for exactly that text. */
async function searchFor(page: Page, text: string) {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  return response;
}

/** Chooses `label` in `select` and returns the search request body that the change sent. */
async function choose(page: Page, select: ReturnType<typeof searchUi>['category'], label: string,
                      match: (body: Record<string, unknown>) => boolean) {
  const response = searchResponseWhere(page, match);
  await select.selectOption({ label });
  return (await response).request().postDataJSON() as Record<string, unknown>;
}

/** Clicks `button` and returns the search request body it sent for `page`. */
async function turnTo(page: Page, button: ReturnType<typeof searchUi>['next'], index: number) {
  const response = searchResponseWhere(page, (body) => body.page === index);
  await button.click();
  return (await response).request().postDataJSON() as Record<string, unknown>;
}

async function absentOrDisabled(button: ReturnType<typeof searchUi>['next']): Promise<boolean> {
  return await button.count() === 0 || await button.isDisabled();
}

/** Seven Medicines `${w} a` … `${w} g` with a shared generic name and Sale Unit (E2E-19-08). */
async function seedSeven(admin: ApiActor, w: string): Promise<{ category: Category; products: Product[] }> {
  const category = await createCategory(admin, `Suggest ${token()}`);
  const products: Product[] = [];
  for (const letter of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    products.push(await seedSearchProduct(admin, category.id,
      { name: `${w} ${letter}`, genericName: `Salt ${w}`, saleUnit: 'Strip of 10 tablets' }));
  }
  return { category, products };
}

test.describe('E2E-19-08 header box and suggestions', () => {
  test('E2E-19-08 one search box is in the header of every store page', t5(), async ({ page, actors }) => {
    const admin = await actors('admin');
    const { category, products } = await seedSeven(admin, word());
    const search = searchUi(page);
    for (const path of ['/', '/categories', `/categories/${category.id}`, `/products/${products[0].id}`, '/search']) {
      await openSearch(page, path);
      await expect(search.form).toHaveCount(1);
      await expect(search.submit).toBeVisible();
      await expect(search.list).toBeHidden();
    }
  });

  test('E2E-19-08 typing shows five suggestions in API order and a See all results row', t5(),
    async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const w = word();
      await seedSeven(admin, w);
      const search = searchUi(page);
      await openSearch(page, '/');
      await searchFor(page, w);
      const expected = (await searchApi(api).search({ q: w })).items.slice(0, 5);
      await expect(search.options).toHaveCount(5);
      for (const [index, card] of expected.entries()) {
        await expect(search.options.nth(index)).toHaveText(suggestionPattern(card));
      }
      await expect(search.options.first()).toContainText(expected[0].name);
      await expect(search.options.first()).toContainText(`Salt ${w} · Strip of 10 tablets`);
      await expect(search.options.first()).toContainText(taka('120.00'));
      await expect(search.seeAll).toBeVisible();
      await expect(search.allOptions.last()).toHaveText(searchCopy.seeAll);
      expectExactPath(page, '/');
    });

  test('E2E-19-08 choosing a suggestion opens the Product and See all results opens /search', t5(),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const w = word();
      const { products } = await seedSeven(admin, w);
      const a = products[0];
      const search = searchUi(page);
      await openSearch(page, '/');
      await searchFor(page, w);
      await search.option(a.name).click();
      await expect(page).toHaveURL(`${frontendUrl}/products/${a.id}`);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(a.name);
      await expect(search.list).toBeHidden();

      await openSearch(page, '/');
      await searchFor(page, w);
      await search.seeAll.click();
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      expectExactPath(page, '/search');
      await expect(search.cards).toHaveCount(7);
    });
});

test.describe('E2E-19-09 as you type', () => {
  test('E2E-19-09 one pause sends one POST with the default body and no query string', t5(),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Typing ${token()}`);
      const w = word();
      await seedSearchProduct(admin, category.id, { name: `${w} a` });
      const search = searchUi(page);
      await page.clock.install();
      await openSearch(page, '/');
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      const seen = recordSearches(page);
      await typeQuery(page, w);
      const response = searchResponse(page, w);
      await page.clock.runFor(300);
      await response;
      // The paused clock also holds animation frames, so let time run before waiting for a paint.
      await page.clock.resume();
      await settle(page);
      expect(seen.requests).toHaveLength(1);
      expect(seen.requests[0].body).toEqual(defaultSearch(w));
      expect(seen.requests[0].url).toBe(apiUrl + searchRoute);
      await expect(search.option(`${w} a`)).toBeVisible();
    });

  test('E2E-19-09 fewer than two characters send nothing', t5(), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Short ${token()}`);
    const w = word();
    await seedSearchProduct(admin, category.id, { name: `${w} a` });
    const search = searchUi(page);
    const seen = recordSearches(page);
    await page.clock.install();
    await openSearch(page, '/');
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    expect(seen.requests, 'opening the page sends no search').toHaveLength(0);
    await typeQuery(page, w[0]);
    await page.clock.runFor(1000);
    const response = searchResponse(page, w.slice(0, 2));
    await search.input.press(w[1]);
    await page.clock.runFor(300);
    await response;
    expect(seen.requests).toHaveLength(1);
    expect(seen.requests[0].body?.q).toBe(w.slice(0, 2));
    await search.input.press('Backspace');
    await page.clock.runFor(1000);
    await page.clock.resume();
    await settle(page);
    expect(seen.requests).toHaveLength(1);
    await expect(search.list).toBeHidden();
  });
});

test.describe('E2E-19-10 results page', () => {
  /** Category with a 10 % Category Discount; `a` with MRP, Sale Unit and an image; `b` and `c` plain. */
  async function seedResults(admin: ApiActor, api: APIRequestContext, w: string) {
    const category = await createCategory(admin, `Results ${token()}`);
    await discountApi(admin).create(discountDraft('CATEGORY', category.id, { kind: 'PERCENTAGE', value: '10' }));
    const a = await seedSearchProduct(admin, category.id, { name: `${w} a`, saleUnit: 'Bottle of 100 ml' }, '200.00',
      '250.00');
    const upload = await uploadImage(api, admin, a.id, validPng(), { altText: `Front of ${w}` });
    expect(upload.status(), 'image upload').toBe(201);
    const image = await upload.json() as { id: string };
    const b = await seedSearchProduct(admin, category.id, { name: `${w} b` });
    const c = await seedSearchProduct(admin, category.id, { name: `Zz ${w}` });
    return { a, b, c, imageId: image.id };
  }

  test('E2E-19-10 Enter opens /search with the heading, count and API order', t5('@cross-16-19', '@cross-15-19'),
    async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const w = word();
      await seedResults(admin, api, w);
      const search = searchUi(page);
      await openSearch(page, '/');
      await searchFor(page, w);
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      expectExactPath(page, '/search');
      await expect(page).toHaveTitle(pageTitle(searchCopy.title));
      await expect(search.heading).toHaveText(searchCopy.heading(w));
      await expect(search.count).toHaveText(searchCopy.resultCount(3));
      await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: w }));
      await expect(search.input).toHaveValue(w);
      await expect(search.list).toBeHidden();
    });

  test('E2E-19-10 cards show price, Discount, Sale Unit, image and one Add, and no stock wording',
    t5('@cross-16-19', '@cross-15-19'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const w = word();
      const { a, b, imageId } = await seedResults(admin, api, w);
      const search = searchUi(page);
      await openSearch(page, '/search');
      await searchFor(page, w);
      const cardA = search.card(a.name);
      await expect(cardA).toContainText('Bottle of 100 ml');
      await expect(cardA.locator('.price')).toHaveText(taka('180.00'));
      await expect(cardA.locator('s.price-was')).toContainText(taka('200.00'));
      await expect(cardA.locator('.badge-sale')).toHaveText('10% OFF');
      const image = cardA.locator('img');
      await expect(image).toHaveAttribute('alt', `Front of ${w}`);
      await expect(image).toHaveAttribute('src', new RegExp(imageId));
      await expect(search.card(b.name).locator('img')).toHaveCount(0);
      await expect(search.main).not.toHaveText(/stock|availab|add to cart/i);
      // Ticket 23: one Add per result card (E10), nothing to buy.
      const cartButtons = await search.main.getByRole('button', { name: /cart|buy/i }).evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label')));
      expect(cartButtons, 'one Add per result card, nothing to buy').toEqual(
        (await search.cardNames.allInnerTexts()).map((name) => `Add ${name.trim()} to cart`));
      await expect(cardA.getByRole('button')).toHaveCount(1);
      await search.cardLink(a.name).click();
      await expect(page).toHaveURL(`${frontendUrl}/products/${a.id}`);
    });
});

test.describe('E2E-19-11 live update', () => {
  test('E2E-19-11 typing on /search replaces the results without a navigation', t5(), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Live ${token()}`);
    const [w1, w2] = [word(), word()];
    const x = await seedSearchProduct(admin, category.id, { name: `${w1} x` });
    const y = await seedSearchProduct(admin, category.id, { name: `${w2} y` });
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w1);
    await expect(search.card(x.name)).toBeVisible();
    const navigations: string[] = [];
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
    await searchFor(page, w2);
    await expect(search.card(y.name)).toBeVisible();
    await expect(search.card(x.name)).toHaveCount(0);
    await expect(search.heading).toHaveText(searchCopy.heading(w2));
    await expect(search.count).toHaveText(searchCopy.resultCount(1));
    expectExactPath(page, '/search');
    expect(navigations, 'no navigation while typing').toEqual([]);
  });
});

test.describe('E2E-19-12 filters and sort', () => {
  let http: APIRequestContext;
  let w: string;
  let c1: Category;
  let c2: Category;
  let a: Product;
  let b: Product;
  let c: Product;
  let w30: string;
  let c30: Category;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    http = await playwright.request.newContext({ baseURL: apiUrl });
    const admin = await ApiActor.open(http, 'admin');
    w = word();
    const mark = token();
    c1 = await createCategory(admin, `Filter ${mark} one`);
    c2 = await createCategory(admin, `Filter ${mark} two`);
    a = await seedSearchProduct(admin, c1.id, { name: `${w} a` }, '50.00');
    b = await seedSearchProduct(admin, c1.id, { name: `${w} b` }, '300.00');
    c = await seedSearchProduct(admin, c2.id, { name: `${w} c` }, '700.00');
    w30 = word();
    c30 = (await seedCategory(admin, 30, { prefix: w30 })).category;
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-12 the category filter narrows and keeps the query', t5(), async ({ page }) => {
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w);
    await expect(search.cards).toHaveCount(3);
    const body = await choose(page, search.category, c1.name, (sent) => sent.categoryId === c1.id);
    expect(body.q).toBe(w);
    await expect(search.cardNames).toHaveText([a.name, b.name]);
    await expect(search.input).toHaveValue(w);
    await expect(search.heading).toHaveText(searchCopy.heading(w));
    await expect(search.count).toHaveText(searchCopy.resultCount(2));
    await choose(page, search.category, searchCopy.allCategories, (sent) => sent.categoryId === null);
    await expect(search.cards).toHaveCount(3);
  });

  test('E2E-19-12 price buckets and sorts change the request and the grid', t5(), async ({ page }) => {
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w);
    await expect(search.cards).toHaveCount(3);
    const bodies: Record<string, unknown>[] = [];
    bodies.push(await choose(page, search.price, searchCopy.priceOptions.UNDER_100, (s) => s.price === 'UNDER_100'));
    await expect(search.cardNames).toHaveText([a.name]);
    bodies.push(await choose(page, search.price, searchCopy.priceOptions.OVER_500, (s) => s.price === 'OVER_500'));
    await expect(search.cardNames).toHaveText([c.name]);
    bodies.push(await choose(page, search.price, searchCopy.priceOptions.ANY, (s) => s.price === 'ANY'));
    await expect(search.cards).toHaveCount(3);
    bodies.push(await choose(page, search.sort, searchCopy.sortOptions.PRICE_DESC, (s) => s.sort === 'PRICE_DESC'));
    await expect(search.cardNames).toHaveText([c.name, b.name, a.name]);
    bodies.push(await choose(page, search.sort, searchCopy.sortOptions.PRICE_ASC, (s) => s.sort === 'PRICE_ASC'));
    await expect(search.cardNames).toHaveText([a.name, b.name, c.name]);
    bodies.push(await choose(page, search.sort, searchCopy.sortOptions.BEST_MATCH, (s) => s.sort === 'BEST_MATCH'));
    await expect(search.cardNames).toHaveText([a.name, b.name, c.name]);
    for (const body of bodies) expect(body.q).toBe(w);
  });

  test('E2E-19-12 a sort, a category or a new query returns to page 1', t5(), async ({ page }) => {
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w30);
    await turnTo(page, search.next, 1);
    await expect(search.pageStatus).toHaveText('Page 2 of 2');
    const sorted = await choose(page, search.sort, searchCopy.sortOptions.PRICE_ASC, (s) => s.sort === 'PRICE_ASC');
    expect(sorted.page).toBe(0);
    await expect(search.pageStatus).toHaveText('Page 1 of 2');
    await expect(search.cards).toHaveCount(24);
    await turnTo(page, search.next, 1);
    const filtered = await choose(page, search.category, c30.name, (s) => s.categoryId === c30.id);
    expect(filtered.page).toBe(0);
    await turnTo(page, search.next, 1);
    const retyped = await searchFor(page, w30.slice(0, 9));
    expect(retyped.request().postDataJSON().page).toBe(0);
  });
});

test.describe('E2E-19-13 pager', () => {
  test('E2E-19-13 Next and Previous are buttons that keep the URL and move focus to the results', t5(),
    async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const w = word();
      await seedCategory(admin, 30, { prefix: w, sellingPrice: '80.00' });
      const search = searchUi(page);
      await openSearch(page, '/search');
      await searchFor(page, w);
      await choose(page, search.price, searchCopy.priceOptions.UNDER_100, (s) => s.price === 'UNDER_100');
      await expect(search.cards).toHaveCount(24);
      await expect(search.pageStatus).toHaveText('Page 1 of 2');
      expect(await absentOrDisabled(search.previous), 'no usable Previous on page 1').toBe(true);
      expect(await search.next.evaluate((element) => element.tagName)).toBe('BUTTON');

      const second = await turnTo(page, search.next, 1);
      expect(second).toEqual(defaultSearch(w, { price: 'UNDER_100', page: 1 }));
      await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: w, price: 'UNDER_100', page: 1 }));
      await expect(search.pageStatus).toHaveText('Page 2 of 2');
      expect(await absentOrDisabled(search.next), 'no usable Next on the last page').toBe(true);
      await expect(search.results).toBeFocused();
      expectExactPath(page, '/search');
      expect(await search.previous.evaluate((element) => element.tagName)).toBe('BUTTON');

      const first = await turnTo(page, search.previous, 0);
      expect(first.page).toBe(0);
      await expect(search.cards).toHaveCount(24);
      await expect(search.pageStatus).toHaveText('Page 1 of 2');
      await expect(search.results).toBeFocused();
    });
});

test.describe('E2E-19-14 reload and a new context', () => {
  test('E2E-19-14 a reload keeps the query, filters, sort and page', t5(), async ({ page, actors }) => {
    const admin = await actors('admin');
    const w = word();
    const { category } = await seedCategory(admin, 30, { prefix: w, sellingPrice: '80.00' });
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w);
    await choose(page, search.category, category.name, (s) => s.categoryId === category.id);
    await choose(page, search.price, searchCopy.priceOptions.UNDER_100, (s) => s.price === 'UNDER_100');
    await choose(page, search.sort, searchCopy.sortOptions.PRICE_ASC, (s) => s.sort === 'PRICE_ASC');
    await turnTo(page, search.next, 1);
    await expect(search.cards).toHaveCount(6);
    const names = await search.cardNames.allInnerTexts();
    const expected = defaultSearch(w, { categoryId: category.id, price: 'UNDER_100', sort: 'PRICE_ASC', page: 1 });
    expect(await storedSearch(page)).toEqual(expected);

    const response = searchResponse(page, w);
    await page.reload();
    expect((await response).request().postDataJSON()).toEqual(expected);
    await expect(search.input).toHaveValue(w);
    await expect.poll(() => selectedLabel(search.category)).toBe(category.name);
    await expect.poll(() => selectedLabel(search.price)).toBe(searchCopy.priceOptions.UNDER_100);
    await expect.poll(() => selectedLabel(search.sort)).toBe(searchCopy.sortOptions.PRICE_ASC);
    await expect(search.pageStatus).toHaveText('Page 2 of 2');
    await expect(search.cardNames).toHaveText(names);
    expectExactPath(page, '/search');

    await openSearch(page, '/');
    await expect(search.input).toHaveValue(w);
  });

  test('E2E-19-14 a new browser context starts with an empty search', t5(), async ({ page, actors, browser }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Fresh ${token()}`);
    const w = word();
    await seedSearchProduct(admin, category.id, { name: `${w} a` });
    await openSearch(page, '/search');
    await searchFor(page, w);
    await expect(searchUi(page).cards).toHaveCount(1);

    const other = await browser.newContext({ baseURL: frontendUrl });
    try {
      const fresh = await other.newPage();
      const seen = recordSearches(fresh);
      const search = searchUi(fresh);
      await openSearch(fresh, '/search');
      await expect(search.input).toHaveValue('');
      await expect(search.prompt).toBeVisible();
      await expect(search.heading).toHaveText(searchCopy.title);
      expect(await storedSearch(fresh)).toBeNull();
      expect(seen.requests).toHaveLength(0);
    } finally {
      await other.close();
    }
  });
});

test.describe('E2E-19-15 states', () => {
  async function seedPair(admin: ApiActor) {
    const category = await createCategory(admin, `States ${token()}`);
    const [w1, w2] = [word(), word()];
    const x = await seedSearchProduct(admin, category.id, { name: `${w1} x` });
    const y = await seedSearchProduct(admin, category.id, { name: `${w2} y` });
    return { w1, w2, x, y };
  }

  test('E2E-19-15 the prompt shows until two characters are typed', t5(), async ({ page, actors }) => {
    const { w1 } = await seedPair(await actors('admin'));
    const search = searchUi(page);
    const seen = recordSearches(page);
    await page.clock.install();
    await openSearch(page, '/search');
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await expect(search.prompt).toBeVisible();
    await expect(search.heading).toHaveText(searchCopy.title);
    await expect(search.cards).toHaveCount(0);
    await expect(search.alert).toHaveCount(0);
    await expect(search.pagination).toHaveCount(0);
    await typeQuery(page, w1[0]);
    await page.clock.runFor(1000);
    await expect(search.prompt).toBeVisible();
    // Positive control: the second letter is sent, so a request for one letter would have been recorded first.
    const response = searchResponse(page, w1.slice(0, 2));
    await search.input.press(w1[1]);
    await page.clock.runFor(300);
    await response;
    await page.clock.resume();
    expect(seen.bodies().map((body) => body?.q)).toEqual([w1.slice(0, 2)]);
  });

  test('E2E-19-15 loading keeps the old results and announces Searching', t5(), async ({ page, actors }) => {
    const { w1, w2, x, y } = await seedPair(await actors('admin'));
    const search = searchUi(page);
    await openSearch(page, '/search');
    await searchFor(page, w1);
    await expect(search.card(x.name)).toBeVisible();
    const gate = await holdSearch(page, w2);
    try {
      // One input event: typing key by key would pass through a 1-letter text, which clears the results.
      await search.input.fill(w2);
      await gate.held;
      await expect(search.results).toHaveAttribute('aria-busy', 'true');
      await expect(search.status).toHaveText(searchCopy.loading);
      await expect(search.card(x.name)).toBeVisible();
    } finally {
      gate.release();
    }
    await gate.settled;
    await expect(search.card(y.name)).toBeVisible();
    await expect(search.card(x.name)).toHaveCount(0);
    await expect(search.results).not.toHaveAttribute('aria-busy', 'true');
    await expect(search.status).not.toHaveText(searchCopy.loading);
  });

  test('E2E-19-15 no match shows the empty state with a link to categories', t5(), async ({ page }) => {
    const search = searchUi(page);
    await openSearch(page, '/search');
    const e = word();
    await searchFor(page, e);
    await expect(search.emptyTitle(e)).toBeVisible();
    await expect(search.browse).toHaveAttribute('href', '/categories');
    await expect(search.cards).toHaveCount(0);
    await expect(search.pagination).toHaveCount(0);
    await expect(search.main).not.toHaveText(/\d{5}-\d{6}/);
    await search.browse.click();
    await expect(page).toHaveURL(`${frontendUrl}/categories`);
  });

  test('E2E-19-15 a failed request shows an alert and Try again recovers', t5(), async ({ page, actors }) => {
    const { w1, x } = await seedPair(await actors('admin'));
    const search = searchUi(page);
    await failSearch(page, 1, w1);
    await openSearch(page, '/search');
    await typeQuery(page, w1);
    await expect(search.alert).toBeVisible();
    await expect(search.alert).toContainText(copyText(searchCopy.errorTitle));
    await expect(search.tryAgain).toBeVisible();
    await expect(search.cards).toHaveCount(0);
    await expect(search.input).toHaveValue(w1);
    const response = searchResponse(page, w1);
    await search.tryAgain.click();
    await response;
    await expect(search.card(x.name)).toBeVisible();
    await expect(search.alert).toHaveCount(0);
  });
});

test.describe('E2E-19-16 signed-in Customer', () => {
  test('E2E-19-16 a signed-in Customer searches without credentials and stays signed in', t5('@cross-03-19'),
    async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Signed ${token()}`);
      const w = word();
      await seedSearchProduct(admin, category.id, { name: `${w} a` });
      await seedSearchProduct(admin, category.id, { name: `${w} b` });
      const customer = syntheticCustomer();
      await register(page, customer);
      await openSearch(page, '/');
      const response = await searchFor(page, w);
      const headers = await response.request().allHeaders();
      expect(Object.keys(headers)).not.toContain('authorization');
      expect(Object.keys(headers)).not.toContain('cookie');
      const refresh = (await page.context().cookies(`${apiUrl}/api/auth/refresh`)).filter(({ name }) => name === 'MW_REFRESH');
      expect(refresh, 'the refresh cookie exists but was not sent').toHaveLength(1);
      expect(await response.json()).toEqual(await (await searchApi(api).raw({ q: w })).json());
      expect((await response.allHeaders())['set-cookie']).toBeUndefined();
      await expect(page.getByRole('banner').getByRole('link', { name: customer.username })).toBeVisible();
    });
});
