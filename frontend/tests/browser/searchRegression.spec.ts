import type { Page } from '@playwright/test';
import {
  ApiActor, createCategory, createProduct, expect, medicineDraft, tabTo, test, token, updateProduct,
} from './catalogSupport';
import {
  failSearch, holdSearch, openSearch, recordSearches, searchApi, searchBody, searchCopy, searchResponse,
  searchResponseWhere, searchRoute, searchStorageKey, searchUi, seedSearchProduct, settle, storedSearch, typeQuery, word,
  type PriceBucket, type SearchSort,
} from './searchSupport';
import { apiLog, apiResponseCount, seedCategory, watchForInjection } from './storefrontSupport';
import { register, syntheticCustomer } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 19 T6 regression specs (E2E-19-17…22): a held older query, hidden Products, privacy of the search text, markup
 * as text, cancellation and the keyboard. Queries are `word()` values and never appear in titles.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t19', '@t19-T6', ...extra] });

async function searchFor(page: Page, text: string) {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  return response;
}

async function seedPair(admin: ApiActor) {
  const category = await createCategory(admin, `Pair ${token()}`);
  const [w1, w2] = [word(), word()];
  const x = await seedSearchProduct(admin, category.id, { name: `${w1} x` });
  const y = await seedSearchProduct(admin, category.id, { name: `${w2} y` });
  return { w1, w2, x, y };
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

/*
 * R1 end to end: the client cancels the older request, so its answer never reaches the page and the newer list stays
 * after the held request ends. The guard that drops an older answer which arrives anyway is proven with a fake that
 * ignores the abort in `useProductSearch.test.tsx`.
 */
test.describe('E2E-19-17 a held older query never replaces a newer one', () => {
  test('E2E-19-17 suggestions keep the newer query after a held older request ends', t6('@t19-ui', '@regression'),
    async ({ page, actors }) => {
      const { w1, w2, x, y } = await seedPair(await actors('admin'));
      const search = searchUi(page);
      await openSearch(page, '/');
      const gate = await holdSearch(page, w1);
      try {
        await typeQuery(page, w1);
        await gate.held;
        await searchFor(page, w2);
        await expect(search.option(y.name)).toBeVisible();
      } finally {
        gate.release();
      }
      await gate.settled;
      await settle(page);
      await expect(search.option(y.name)).toBeVisible();
      await expect(search.option(x.name)).toHaveCount(0);
      await expect(search.input).toHaveValue(w2);
    });

  test('E2E-19-17 the results page keeps the newer query after a held older request ends', t6('@t19-ui', '@regression'),
    async ({ page, actors }) => {
      const { w1, w2, x, y } = await seedPair(await actors('admin'));
      const search = searchUi(page);
      await openSearch(page, '/search');
      const gate = await holdSearch(page, w1);
      try {
        await typeQuery(page, w1);
        await gate.held;
        await searchFor(page, w2);
        await expect(search.card(y.name)).toBeVisible();
      } finally {
        gate.release();
      }
      await gate.settled;
      await settle(page);
      await expect(search.card(y.name)).toBeVisible();
      await expect(search.card(x.name)).toHaveCount(0);
      await expect(search.input).toHaveValue(w2);
      await expect(search.heading).toHaveText(searchCopy.heading(w2));
      await expect(search.count).toHaveText(searchCopy.resultCount(1));
      expect((await storedSearch(page))?.q).toBe(w2);
    });
});

test.describe('E2E-19-18 inactive and unpriced Products never appear', () => {
  async function seedVisibility(admin: ApiActor) {
    const category = await createCategory(admin, `Hidden ${token()}`);
    const w = word();
    const live = await seedSearchProduct(admin, category.id, { name: `${w} live` });
    const shown = await seedSearchProduct(admin, category.id, { name: `${w} off` });
    const off = await updateProduct(admin, shown, { active: false });
    const draft = await createProduct(admin, medicineDraft(category.id, { name: `${w} draft` }));
    return { category, w, live, off, draft };
  }

  test('E2E-19-18 the API never returns an inactive or never-priced Product', t6('@t19-api', '@regression', '@cross-14-19'),
    async ({ actors, api }) => {
      const admin = await actors('admin');
      const { category, w, live, off, draft } = await seedVisibility(admin);
      const search = searchApi(api);
      const first = await search.search({ q: w });
      expect(first.items.map((item) => item.id)).toEqual([live.id]);
      expect(first.totalItems).toBe(1);
      const prices: PriceBucket[] = ['ANY', 'UNDER_100', 'FROM_100_TO_500', 'OVER_500'];
      const sorts: SearchSort[] = ['BEST_MATCH', 'PRICE_ASC', 'PRICE_DESC'];
      for (const price of prices) {
        for (const sort of sorts) {
          const ids = await search.ids({ q: w, categoryId: category.id, price, sort });
          expect(ids).not.toContain(off.id);
          expect(ids).not.toContain(draft.id);
        }
      }
      await updateProduct(admin, off, { active: true });
      expect(await search.ids({ q: w })).toEqual([live.id, off.id]);
    });

  test('E2E-19-18 the header and results page show a reactivated Product without a reload',
    t6('@t19-ui', '@regression', '@cross-14-19'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const { w, off } = await seedVisibility(admin);
      const search = searchUi(page);
      await openSearch(page, '/');
      await searchFor(page, w);
      await expect(search.options).toHaveCount(1);
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      await expect(search.cards).toHaveCount(1);
      await updateProduct(admin, off, { active: true });
      await searchFor(page, w.slice(0, 9));
      await searchFor(page, w);
      await expect(search.cards).toHaveCount(2);
    });
});

test.describe('E2E-19-19 privacy of the search text', () => {
  test('E2E-19-19 the search text is in no URL, console line, cookie, storage entry, history state or API log',
    t6('@t19-ui', '@regression', '@security'), async ({ page, actors }) => {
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
});

test.describe('E2E-19-20 markup is shown as text', () => {
  test('E2E-19-20 a Product name with markup is text in suggestions and cards', t6('@t19-ui', '@security'),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Markup ${token()}`);
      const w = word();
      const name = `<script>window.__t17=1</script>${w}`;
      await seedSearchProduct(admin, category.id, { name });
      await seedSearchProduct(admin, category.id,
        { name: `${w} plain`, description: `<img src=x onerror="window.__t17=2"> ${w}` });
      const guard = watchForInjection(page);
      const search = searchUi(page);
      await openSearch(page, '/');
      await searchFor(page, w);
      await expect(search.option(name)).toBeVisible();
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      await expect(search.cardLink(name)).toBeVisible();
      await guard.assertInert();
      await expect(search.main.locator('script', { hasText: '__t17' })).toHaveCount(0);
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
    });

  test('E2E-19-20 a query with markup is text in the heading, empty state and after a reload',
    t6('@t19-ui', '@security'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Query markup ${token()}`);
      const w = word();
      const control = await seedSearchProduct(admin, category.id, { name: `${w} plain` });
      const guard = watchForInjection(page);
      const search = searchUi(page);
      await openSearch(page, '/search');
      await searchFor(page, w);
      await expect(search.card(control.name)).toBeVisible();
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

test.describe('E2E-19-21 a superseded request is cancelled', () => {
  test('E2E-19-21 a new query aborts the request in flight', t6('@t19-ui', '@regression'), async ({ page, actors }) => {
    const { w1, w2, y } = await seedPair(await actors('admin'));
    const search = searchUi(page);
    await openSearch(page, '/');
    const gate = await holdSearch(page, w1);
    try {
      await typeQuery(page, w1);
      await gate.held;
      const failed = page.waitForEvent('requestfailed', (request) => request.method() === 'POST'
        && request.url().endsWith(searchRoute) && searchBody(request)?.q === w1);
      const newer = searchFor(page, w2);
      const request = await failed;
      expect(request.failure()?.errorText).toContain('ERR_ABORTED');
      expect((await newer).status()).toBe(200);
      await expect(search.option(y.name)).toBeVisible();
    } finally {
      gate.release();
    }
  });
});

test.describe('E2E-19-22 keyboard', () => {
  async function seedThree(admin: ApiActor) {
    const category = await createCategory(admin, `Keys ${token()}`);
    const w = word();
    const [a, b, c] = [
      await seedSearchProduct(admin, category.id, { name: `${w} a` }),
      await seedSearchProduct(admin, category.id, { name: `${w} b` }),
      await seedSearchProduct(admin, category.id, { name: `${w} c` }),
    ];
    return { w, a, b, c };
  }

  test('E2E-19-22 arrow keys move the active option and Enter opens it', t6('@t19-ui'), async ({ page, actors }) => {
    const { w, a, b, c } = await seedThree(await actors('admin'));
    const search = searchUi(page);
    await openSearch(page, '/');
    await tabTo(page, search.input);
    const response = searchResponse(page, w);
    await page.keyboard.type(w);
    await response;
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

  test('E2E-19-22 Escape closes the list and Tab reaches the Search button', t6('@t19-ui'), async ({ page, actors }) => {
    const { w } = await seedThree(await actors('admin'));
    const search = searchUi(page);
    await openSearch(page, '/');
    await tabTo(page, search.input);
    const response = searchResponse(page, w);
    await page.keyboard.type(w);
    await response;
    await expect(search.options).toHaveCount(3);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(search.list).toBeHidden();
    await expect(search.input).toHaveAttribute('aria-expanded', 'false');
    await expect(search.input).toHaveValue(w);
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
});

test('E2E-19-28 signing out forgets the search, so the next person on the device does not see it',
  t6('@security'), async ({ page }) => {
    const first = syntheticCustomer();
    await register(page, first);
    await openSearch(page, '/search');
    const ui = searchUi(page);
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
