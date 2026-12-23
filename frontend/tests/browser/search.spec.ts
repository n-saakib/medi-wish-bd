import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ApiActor, chooseWithArrowKeys, createCategory, expect, tabTo, test, token, type Product } from './catalogSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft } from './discountSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  copyText, defaultSearch, expectExactPath, expectSearchRejected, expectTallTargets, failSearch, hasFocusRing, openSearch,
  recordSearches, searchApi, searchCopy, searchResponse, searchResponseWhere, searchRoute, searchStorageKey, searchUi,
  seedSearchProduct, selectedLabel, settle, storedSearch, suggestionPattern, typeQuery, word,
} from './searchSupport';
import { apiLog, apiResponseCount, pageTitle, seedCategory, taka, watchForInjection } from './storefrontSupport';
import { register, syntheticCustomer } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Public typo-tolerant search (Ticket 19): the header search box and the `/search` page against the real jar and Next.
 * Every query is a `word()` (E2E plan §2) and never appears in a title. Each case opens a page with the header box, so a
 * missing box is the first failure.
 */
const t19 = (...extra: string[]) => ({ tag: ['@t19', '@t19-ui', ...extra] });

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

/** Text with up to three rounds of `+`→space and `%XX` decoding, as E2E-13-03 does. */
function percentDecoded(text: string): string[] {
  const forms = [text];
  let current = text;
  for (let round = 0; round < 3; round += 1) {
    current = current.replace(/\+/g, ' ').replace(/(%[0-9a-fA-F]{2})+/g, (run) => {
      try { return decodeURIComponent(run); } catch { return run; }
    });
    forms.push(current);
  }
  return forms;
}

test('E2E-19-08 E2E-19-10 E2E-19-23 the header box suggests five Products in API order, and a choice, See all results or Enter opens the Product or /search with the count and the cards',
  t19('@t19-T5', '@t19-T7', '@smoke', '@cross-15-19', '@cross-16-19'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    // Seven Medicines `${w} a` … `${w} g` with a shared generic name and Sale Unit.
    const w = word();
    const suggested = await createCategory(admin, `Suggest ${token()}`);
    const products: Product[] = [];
    for (const letter of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
      products.push(await seedSearchProduct(admin, suggested.id,
        { name: `${w} ${letter}`, genericName: `Salt ${w}`, saleUnit: 'Strip of 10 tablets' }));
    }
    // A category with a 10 % Category Discount: `a` with MRP, Sale Unit and an image; `b` and `c` plain.
    const v = word();
    const results = await createCategory(admin, `Results ${token()}`);
    await discountApi(admin).create(discountDraft('CATEGORY', results.id, { kind: 'PERCENTAGE', value: '10' }));
    const a = await seedSearchProduct(admin, results.id, { name: `${v} a`, saleUnit: 'Bottle of 100 ml' }, '200.00', '250.00');
    const upload = await uploadImage(api, admin, a.id, validPng(), { altText: `Front of ${v}` });
    expect(upload.status(), 'image upload').toBe(201);
    const imageId = (await upload.json() as { id: string }).id;
    const b = await seedSearchProduct(admin, results.id, { name: `${v} b` });
    await seedSearchProduct(admin, results.id, { name: `Zz ${v}` });
    const search = searchUi(page);

    await test.step('one search box is in the header of every store page', async () => {
      for (const path of ['/', '/categories', `/categories/${suggested.id}`, `/products/${products[0].id}`, '/search']) {
        await openSearch(page, path);
        await expect(search.form).toHaveCount(1);
        await expect(search.submit).toBeVisible();
        await expect(search.list).toBeHidden();
      }
    });

    await test.step('typing shows five suggestions in API order and a See all results row', async () => {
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

    await test.step('choosing a suggestion opens the Product and See all results opens /search', async () => {
      const first = products[0];
      await search.option(first.name).click();
      await expect(page).toHaveURL(`${frontendUrl}/products/${first.id}`);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(first.name);
      await expect(search.list).toBeHidden();

      await openSearch(page, '/');
      await searchFor(page, w);
      await search.seeAll.click();
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      expectExactPath(page, '/search');
      await expect(search.cards).toHaveCount(7);
    });

    const started = Date.now();
    await test.step('Enter opens /search with the heading, count and API order', async () => {
      await openSearch(page, '/');
      await searchFor(page, v);
      await expect(search.option(a.name)).toBeVisible();
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      expectExactPath(page, '/search');
      await expect(page).toHaveTitle(pageTitle(searchCopy.title));
      await expect(search.heading).toHaveText(searchCopy.heading(v));
      await expect(search.count).toHaveText(searchCopy.resultCount(3));
      await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: v }));
      await expect(search.input).toHaveValue(v);
      await expect(search.list).toBeHidden();
    });

    await test.step('cards show price, Discount, Sale Unit, image and one Add, and no stock wording', async () => {
      const cardA = search.card(a.name);
      await expect(cardA).toContainText('Bottle of 100 ml');
      await expect(cardA.locator('.price')).toHaveText(taka('180.00'));
      await expect(cardA.locator('s.price-was')).toContainText(taka('200.00'));
      await expect(cardA.locator('.badge-sale')).toHaveText('10% OFF');
      const image = cardA.locator('img');
      await expect(image).toHaveAttribute('alt', `Front of ${v}`);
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
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(a.name);
    });

    await expectSearchRejected(await searchApi(api).raw({ q: v[0] }));
    expect(Date.now() - started, 'type, Enter, open the Product and a rejected query within 30 s').toBeLessThan(30_000);
  });

test('E2E-19-11 E2E-19-12 E2E-19-13 E2E-19-14 typing on /search replaces the results; filters, sort and pages keep the query out of the address and survive a reload; a new context starts empty',
  t19('@t19-T5'), async ({ page, actors, api, browser }) => {
    test.setTimeout(180_000);
    const admin = await actors('admin');
    const w = word();
    const { category } = await seedCategory(admin, 30, { prefix: w, sellingPrice: '80.00' });
    const other = await createCategory(admin, `Live ${token()}`);
    const dear = await seedSearchProduct(admin, other.id, { name: `${w} zz` }, '700.00');
    const x = await seedSearchProduct(admin, other.id, { name: `${word()} x` });
    const earlier = x.name.split(' ')[0];
    const search = searchUi(page);

    await test.step('typing on /search replaces the results without a navigation', async () => {
      await openSearch(page, '/search');
      await searchFor(page, earlier);
      await expect(search.card(x.name)).toBeVisible();
      const navigations: string[] = [];
      const onNavigation = (frame: ReturnType<Page['mainFrame']>) => {
        if (frame === page.mainFrame()) navigations.push(frame.url());
      };
      page.on('framenavigated', onNavigation);
      await searchFor(page, w);
      await expect(search.count).toHaveText(searchCopy.resultCount(31));
      await expect(search.card(x.name)).toHaveCount(0);
      await expect(search.heading).toHaveText(searchCopy.heading(w));
      expectExactPath(page, '/search');
      expect(navigations, 'no navigation while typing').toEqual([]);
      page.off('framenavigated', onNavigation);
    });

    await test.step('the category filter narrows and keeps the query; a sort changes the grid', async () => {
      const body = await choose(page, search.category, category.name, (sent) => sent.categoryId === category.id);
      expect(body.q).toBe(w);
      await expect(search.count).toHaveText(searchCopy.resultCount(30));
      await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: w, categoryId: category.id }));
      await expect(search.input).toHaveValue(w);
      await expect(search.heading).toHaveText(searchCopy.heading(w));
      await choose(page, search.category, searchCopy.allCategories, (sent) => sent.categoryId === null);
      await expect(search.count).toHaveText(searchCopy.resultCount(31));
      const sorted = await choose(page, search.sort, searchCopy.sortOptions.PRICE_DESC, (s) => s.sort === 'PRICE_DESC');
      expect(sorted.q).toBe(w);
      await expect(search.cardNames.first()).toHaveText(dear.name);
      await choose(page, search.sort, searchCopy.sortOptions.BEST_MATCH, (s) => s.sort === 'BEST_MATCH');
      expectExactPath(page, '/search');
    });

    await test.step('Next and Previous are buttons that keep the URL and move focus to the results', async () => {
      const bucket = await choose(page, search.price, searchCopy.priceOptions.UNDER_100, (s) => s.price === 'UNDER_100');
      expect(bucket.q).toBe(w);
      await expect(search.count).toHaveText(searchCopy.resultCount(30));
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

    await test.step('a reload keeps the query, filters, sort and page', async () => {
      await choose(page, search.category, category.name, (s) => s.categoryId === category.id);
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

    await test.step('a new browser context starts with an empty search', async () => {
      const context = await browser.newContext({ baseURL: frontendUrl });
      try {
        const fresh = await context.newPage();
        const seen = recordSearches(fresh);
        const ui = searchUi(fresh);
        await openSearch(fresh, '/search');
        await expect(ui.input).toHaveValue('');
        await expect(ui.prompt).toBeVisible();
        await expect(ui.heading).toHaveText(searchCopy.title);
        expect(await storedSearch(fresh)).toBeNull();
        expect(seen.requests).toHaveLength(0);
      } finally {
        await context.close();
      }
    });
  });

test('E2E-19-19 the search text is in no URL, console line, cookie, storage entry of another key, history state or API log',
  t19('@t19-T6', '@regression', '@security'), async ({ page, actors }) => {
    test.setTimeout(180_000);
    const admin = await actors('admin');
    const [w1, w2] = [word(), word()];
    const query = `${w1} ${w2}`;
    const { category } = await seedCategory(admin, 30, { prefix: query });
    const search = searchUi(page);

    const navigations: string[] = [];
    const requestUrls: string[] = [];
    const consoleText: string[] = [];
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
    page.on('request', (request) => { requestUrls.push(request.url()); });
    page.on('console', (message) => { consoleText.push(message.text()); });
    const seen = recordSearches(page);
    let answered = 0;
    page.on('response', (response) => {
      const request = response.request();
      if (request.method() === 'POST' && request.url().endsWith(searchRoute)) answered += 1;
    });
    const logged = apiResponseCount();

    await openSearch(page, '/');
    // One input event each time, so a slow key gap cannot send a prefix of the query.
    const typed = searchResponse(page, query);
    await search.input.fill(query);
    await typed;
    await search.input.press('Enter');
    await expect(page).toHaveURL(`${frontendUrl}/search`);
    const filtered = searchResponseWhere(page, (body) => body.categoryId === category.id);
    await search.category.selectOption({ label: category.name });
    await filtered;
    const second = searchResponseWhere(page, (body) => body.page === 1);
    await search.next.click();
    await second;
    await search.cardNames.first().click();
    await expect(page).toHaveURL(new RegExp(`^${frontendUrl}/products/`));
    await page.goBack();
    await expect(page).toHaveURL(`${frontendUrl}/search`);
    const reloaded = searchResponse(page, query);
    await page.reload();
    await reloaded;

    const bodies = seen.bodies();
    expect(bodies.length, 'at least three search POSTs').toBeGreaterThanOrEqual(3);
    for (const body of bodies) expect(body?.q === query, 'every search body carries the query').toBe(true);
    expect(bodies[0], 'the first search sends the default body').toEqual(defaultSearch(query));
    for (const request of seen.requests) expect(request.url, 'a search POST has no query string').toBe(apiUrl + searchRoute);
    expect((await storedSearch(page))?.q === query, 'the session store holds the query').toBe(true);

    // A second visit: a one-letter text and a failed search cover the prompt and error paths.
    await openSearch(page, '/search');
    await typeQuery(page, w1[0]);
    await expect(search.prompt).toBeVisible();
    await failSearch(page, 1, query);
    await search.input.fill(query);
    await expect(search.alert).toBeVisible();

    await expect.poll(() => apiResponseCount(), { timeout: 15_000 }).toBeGreaterThanOrEqual(logged + answered);
    const surfaces: [string, string][] = [
      ['page URLs', navigations.join('\n')],
      ['request URLs', requestUrls.join('\n')],
      ['console', consoleText.join('\n')],
      ['document.cookie', await page.evaluate(() => document.cookie)],
      ['cookies', JSON.stringify(await page.context().cookies())],
      ['localStorage', await page.evaluate(() => JSON.stringify(Object.entries(localStorage)))],
      ['history.state', await page.evaluate(() => JSON.stringify(history.state))],
      ['other sessionStorage', await page.evaluate((key) => JSON.stringify(Object.entries(sessionStorage)
        .filter(([name]) => name !== key)), searchStorageKey)],
      ['API log', apiLog()],
    ];
    for (const [surface, text] of surfaces) {
      for (const form of percentDecoded(text)) {
        expect(form.includes(w1) || form.includes(w2), `no search text in ${surface}`).toBe(false);
      }
    }
  });

test('E2E-19-28 E2E-19-16 a signed-in Customer searches without credentials, and signing out forgets the search',
  t19('@t19-T5', '@t19-T6', '@security', '@cross-03-19'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Signed ${token()}`);
    const w = word();
    await seedSearchProduct(admin, category.id, { name: `${w} a` });
    await seedSearchProduct(admin, category.id, { name: `${w} b` });
    const first = syntheticCustomer();
    await register(page, first);
    const ui = searchUi(page);

    await test.step('the search sends neither a token nor a cookie, and the Customer stays signed in', async () => {
      await openSearch(page, '/');
      const response = await searchFor(page, w);
      const headers = await response.request().allHeaders();
      expect(Object.keys(headers)).not.toContain('authorization');
      expect(Object.keys(headers)).not.toContain('cookie');
      const refresh = (await page.context().cookies(`${apiUrl}/api/auth/refresh`)).filter(({ name }) => name === 'MW_REFRESH');
      expect(refresh, 'the refresh cookie exists but was not sent').toHaveLength(1);
      expect(await response.json()).toEqual(await (await searchApi(api).raw({ q: w })).json());
      expect((await response.allHeaders())['set-cookie']).toBeUndefined();
      await expect(page.getByRole('banner').getByRole('link', { name: first.username })).toBeVisible();
    });

    await test.step('after sign-out the next person on the device does not see the search', async () => {
      await openSearch(page, '/search');
      const text = word();
      await searchFor(page, text);
      await settle(page);
      expect(await storedSearch(page)).toMatchObject({ q: text });

      await page.goto('/account');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(page).toHaveURL('/');
      await expect(ui.input).toHaveValue('');
      expect(await storedSearch(page)).toBeNull();

      await register(page, syntheticCustomer());
      await openSearch(page, '/search');
      await expect(ui.input).toHaveValue('');
      await expect(ui.prompt).toBeVisible();
      expect(await storedSearch(page)).toBeNull();
      expect(await page.content()).not.toContain(text);
    });
  });

test.describe('keyboard and layout', () => {
  let http: APIRequestContext;
  let w: string;
  let cheapest: string;

  /**
   * 25 Products `${w} aa` … at 120.00 plus `${w} zz` at 10.00: 26 matches, two result pages. `zz` is last by best match
   * (page 2) and first by price, so a keyboard sort visibly changes the first card.
   */
  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    http = await playwright.request.newContext({ baseURL: apiUrl });
    w = word();
    const admin = await ApiActor.open(http, 'admin');
    const { category } = await seedCategory(admin, 25, { prefix: w });
    cheapest = (await seedSearchProduct(admin, category.id, { name: `${w} zz` }, '10.00')).name;
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-22 E2E-19-24 arrow keys, Enter, Escape and Tab work in the search box, every control shows the focus ring, and the sort works by keyboard',
    t19('@t19-T6', '@t19-T7'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Keys ${token()}`);
      const three = word();
      const a = await seedSearchProduct(admin, category.id, { name: `${three} a` });
      const b = await seedSearchProduct(admin, category.id, { name: `${three} b` });
      const c = await seedSearchProduct(admin, category.id, { name: `${three} c` });
      const search = searchUi(page);
      const typeByKeyboard = async () => {
        await openSearch(page, '/');
        await tabTo(page, search.input);
        const response = searchResponse(page, three);
        await page.keyboard.type(three);
        await response;
      };

      await test.step('arrow keys move the active option and Enter opens it', async () => {
        await typeByKeyboard();
        await expect(search.input).toHaveAttribute('aria-expanded', 'true');
        const selected = search.list.locator('[role="option"][aria-selected="true"]');
        await expect(selected).toHaveCount(0);
        const expectActive = async (name: string) => {
          const option = search.option(name);
          await expect(option).toHaveAttribute('aria-selected', 'true');
          await expect(selected).toHaveCount(1);
          const id = await option.getAttribute('id');
          expect(id, 'the option has an id').toBeTruthy();
          await expect(search.input).toHaveAttribute('aria-activedescendant', id!);
          await expect(search.input).toBeFocused();
        };
        await page.keyboard.press('ArrowDown');
        await expectActive(a.name);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expectActive(c.name);
        await page.keyboard.press('ArrowUp');
        await expectActive(b.name);
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(`${frontendUrl}/products/${b.id}`);
      });

      await test.step('Escape closes the list and Tab reaches the Search button', async () => {
        await typeByKeyboard();
        await expect(search.options).toHaveCount(3);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Escape');
        await expect(search.list).toBeHidden();
        await expect(search.input).toHaveAttribute('aria-expanded', 'false');
        await expect(search.input).toHaveValue(three);
        await expect(search.input).toBeFocused();
        await expect(search.input).not.toHaveAttribute('aria-activedescendant');
        await page.keyboard.press('ArrowDown');
        await expect(search.list).toBeVisible();
        await expect(search.options).toHaveCount(3);
        await page.keyboard.press('Tab');
        await expect(search.submit).toBeFocused();
        await expect(search.list).toBeHidden();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(`${frontendUrl}/search`);
        await expect(search.cards).toHaveCount(3);
      });

      await test.step('every control shows the focus ring and the sort works by keyboard alone', async () => {
        await openSearch(page, '/search');
        await searchFor(page, w);
        await expect(search.cards).toHaveCount(24);
        await expect(search.cardNames.first()).not.toHaveText(cheapest);
        for (const control of [search.input, search.submit, search.category, search.price, search.sort,
          search.cardNames.first(), search.next]) {
          await tabTo(page, control);
          expect(await hasFocusRing(control), 'a visible focus ring').toBe(true);
          if (control !== search.sort) continue;
          // Keyboard-only sort while the select has focus: the cheapest Product moves from page 2 to the first card.
          const sorted = searchResponseWhere(page, (body) => body.sort === 'PRICE_ASC');
          await chooseWithArrowKeys(page, search.sort, searchCopy.sortOptions.PRICE_ASC);
          expect((await sorted).request().postDataJSON().q).toBe(w);
          await expect(search.cardNames.first()).toHaveText(cheapest);
          await expect(search.cards).toHaveCount(24);
          await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: w, sort: 'PRICE_ASC' }));
        }
      });
    });

  test('E2E-19-24 E2E-19-25 at 375 and 1280 px there is no sideways scroll, targets are 44 px, and the box, list and grid are placed right',
    t19('@t19-T7'), async ({ page }) => {
      test.setTimeout(180_000);
      const search = searchUi(page);
      const headings = page.locator('h1');
      const combobox = async () => {
        await expect(page.getByRole('search')).toHaveCount(1);
        await expect(search.input).toHaveAttribute('aria-autocomplete', 'list');
        await expect(search.input).toHaveAttribute('aria-expanded', 'false');
        await expect(search.input).toHaveAttribute('aria-controls', /\S/);
      };

      for (const viewport of [{ narrow: true, width: 375, height: 812 }, { narrow: false, width: 1280, height: 800 }]) {
        await test.step(`${viewport.width}×${viewport.height}`, async () => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto('/');
          await page.evaluate(() => sessionStorage.clear());
          const noScroll = async (state: string) => {
            const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
            expect(widths.scroll, `no horizontal page scroll at ${viewport.width} px: ${state}`).toBeLessThanOrEqual(widths.inner);
          };
          const inside = async (locator: Locator, name: string) => {
            const box = await locator.boundingBox();
            expect(box, `${name} is measurable`).not.toBeNull();
            expect(box!.x, `${name} starts inside the viewport`).toBeGreaterThanOrEqual(0);
            expect(box!.x + box!.width, `${name} ends inside the viewport`).toBeLessThanOrEqual(viewport.width);
          };

          for (const path of ['/', '/categories', '/search']) {
            await openSearch(page, path);
            await noScroll(path);
            if (path !== '/categories') await combobox();
          }
          await expect(search.prompt).toBeVisible();
          await expect(headings).toHaveCount(1);
          const input = await search.input.boundingBox();
          expect(input?.width ?? 0, 'search box width').toBeGreaterThanOrEqual(200);

          await searchFor(page, w);
          await expect(search.cards).toHaveCount(24);
          await noScroll('results');
          for (const [select, name] of [[search.category, 'category'], [search.price, 'price'], [search.sort, 'sort']] as const) {
            await expect(select).toBeVisible();
            await inside(select, name);
            expect(await select.evaluate((element) => element.tagName)).toBe('SELECT');
          }
          await expect(search.status).toHaveCount(1);
          expect(await search.status.getAttribute('aria-live') ?? 'polite').toBe('polite');
          await expect(headings).toHaveCount(1);
          for (const image of await search.main.locator('img').all()) await expect(image).toHaveAttribute('alt', /\S/);
          const boxes = (await Promise.all((await search.cards.all()).map((card) => card.boundingBox())))
            .filter((box): box is NonNullable<typeof box> => box !== null);
          const top = Math.min(...boxes.map((box) => box.y));
          const columns = new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x))).size;
          if (viewport.narrow) expect(columns, 'grid columns').toBe(2);
          else expect(columns, 'grid columns').toBeGreaterThanOrEqual(4);
          await expectTallTargets([search.form, search.main]);

          const empty = word();
          await searchFor(page, empty);
          await expect(search.emptyTitle(empty)).toBeVisible();
          await expect(headings).toHaveCount(1);
          await expectTallTargets([search.form, search.main]);

          const failing = word();
          await failSearch(page, 1, failing);
          await typeQuery(page, failing);
          await expect(search.alert).toBeVisible();
          await expect(search.alert).toContainText(copyText(searchCopy.errorTitle));
          await expect(headings).toHaveCount(1);
          await expectTallTargets([search.form, search.main]);

          await typeQuery(page, '');
          await expect(search.prompt).toBeVisible();
          await expect(headings).toHaveCount(1);

          // The suggestion list exists only off `/search`; there the results are shown instead.
          await openSearch(page, '/');
          await searchFor(page, w);
          await expect(search.list).toBeVisible();
          await expect(search.input).toHaveAttribute('aria-expanded', 'true');
          expect(await search.list.getAttribute('id')).toBe(await search.input.getAttribute('aria-controls'));
          await noScroll('suggestion list');
          await inside(search.list, 'suggestion list');
          const form = (await search.form.boundingBox())!;
          const logo = (await page.getByRole('banner').getByRole('link').first().boundingBox())!;
          if (viewport.narrow) {
            expect(form.y, 'the box wraps under the logo row').toBeGreaterThanOrEqual(logo.y + logo.height);
          } else {
            expect(form.y < logo.y + logo.height && form.y + form.height > logo.y, 'the box shares the logo row').toBe(true);
          }
          await expectTallTargets([search.form, search.list]);
          for (const option of await search.allOptions.all()) {
            await expect(option).toHaveAttribute('id', /\S/);
            expect((await option.boundingBox())?.height ?? 0, 'option height').toBeGreaterThanOrEqual(44);
          }

          await search.input.press('Escape');
          await search.submit.click();
          await expect(page).toHaveURL(`${frontendUrl}/search`);
          await expect(search.cards).toHaveCount(24);
        });
      }
    });
});

test('E2E-19-20 a Product name and a query with markup are text in suggestions, cards and the heading',
  t19('@chrome-only', '@t19-T6', '@security'), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Markup ${token()}`);
    const w = word();
    const name = `<script>window.__t17=1</script>${w}`;
    await seedSearchProduct(admin, category.id, { name });
    const control = await seedSearchProduct(admin, category.id,
      { name: `${w} plain`, description: `<img src=x onerror="window.__t17=2"> ${w}` });
    const guard = watchForInjection(page);
    const search = searchUi(page);

    await test.step('a Product name with markup is text in suggestions and cards', async () => {
      await openSearch(page, '/');
      await searchFor(page, w);
      await expect(search.option(name)).toBeVisible();
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      await expect(search.cardLink(name)).toBeVisible();
      await expect(search.card(control.name)).toBeVisible();
      await guard.assertInert();
      await expect(search.main.locator('script', { hasText: '__t17' })).toHaveCount(0);
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
    });

    await test.step('a query with markup is text in the heading, empty state and after a reload', async () => {
      // A fresh word keeps the markup query unique in the shared schema (Ticket 17 descriptions hold the markup).
      const query = `<img src=x onerror="window.__t17=2"> ${word()}`;
      await searchFor(page, query);
      await search.input.press('Enter');
      await expect(search.heading).toHaveText(searchCopy.heading(query));
      await expect(search.emptyTitle(query)).toBeVisible();
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
      await guard.assertInert();
      const reloaded = searchResponse(page, query);
      await page.reload();
      await reloaded;
      await expect(search.input).toHaveValue(query);
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
      await guard.assertInert();
    });
  });
