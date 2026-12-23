import type { Page } from '@playwright/test';
import { sessionTables } from './catalogImportSupport';
import { createCategory, expect, token } from './catalogSupport';
import {
  addFromCard, addFromProductPage, cardCart, cartApi, cartCopy, cartTableCounts, cartUi, expectCartShows, expectHeaderCount,
  expectNoGuestCart, failMerge, failQuote, hasQuantities, openCart, quoteBody, quoteResponseWhere, recordQuotes, seedCartProduct,
  signInWithCart, signOutOfAccount, stepperCount, storedAccountCart, storedCart, storedQuantities, writeStoredCart, test,
} from './cartSupport';
import { orderTableCounts } from './checkoutSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { openSearch, searchResponse, settle, storedSearch, typeQuery, word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 23 T6 browser regressions (R-1…R-5): no pack conversion, no stock change, no duplicate add, no cart leaking
 * across tabs or sessions, and tampered storage. Their backend halves live in `PublicCartQuoteIT` (S-1),
 * `AccountCartRegressionIT` (S-2, Rec-2) and `ConcurrentAccountCartIT` (C-1). Written test-first: each test fails on the missing Add button, Product page form or quote
 * route (403 from the CSRF filter until T4).
 */
const t6 = (...extra: string[]) => ({ tag: ['@t23', '@t23-T6', '@regression', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

test('R-1 a Box of 50 strips at quantity 2 is priced as two boxes and keeps its Sale Unit text', t6(),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Box ${token()}`);
    const box = await seedCartProduct(admin, category.id, `${word()} Glucosense`, '1150.00', null,
      { saleUnit: 'Box of 50 strips' });
    await openStorefront(page, `/products/${box.id}`);
    await addFromProductPage(page, box.name, 2);
    await expect.poll(() => storedQuantities(page)).toEqual({ [box.id]: 2 });
    expect((await storedCart(page))!.lines[0].saleUnit).toBe('Box of 50 strips');

    const quote = await cartApi(api).quote([{ productId: box.id, quantity: 2 }]);
    expect([quote.lines[0].lineTotal, quote.lines[0].product!.saleUnit]).toEqual(['2300.00', 'Box of 50 strips']);
    const ui = cartUi(page);
    await openCart(page);
    await expectCartShows(page, quote);
    await expect(ui.line(box.name)).toContainText(cartCopy.unitPrice('Box of 50 strips', taka('1150.00')));
    await expect(ui.line(box.name)).toContainText(taka('2300.00'));
    await expect.poll(() => ui.count(box.name), 'the quantity is shown as boxes, not strips').toBe(2);
  });

test('R-2 adding, editing and quoting change no row in any table', t6(), async ({ page, actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Rows ${token()}`);
  const a = await seedCartProduct(admin, category.id, `${word()} rows`, '30.00');
  const b = await seedCartProduct(admin, category.id, `${word()} more`, '40.00');
  const before = tableFingerprints(sessionTables);

  await openStorefront(page, `/categories/${category.id}`);
  await addFromCard(storefront(page).card(a.name), a.name);
  await openStorefront(page, `/products/${b.id}`);
  await addFromProductPage(page, b.name, 5);
  await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 5 });
  const ui = cartUi(page);
  await openCart(page);
  await expect(ui.lines).toHaveCount(2);
  const edited = quoteResponseWhere(page, (lines) => hasQuantities(lines, { [a.id]: 2, [b.id]: 5 }));
  await ui.increase(a.name).click();
  expect((await edited).status()).toBe(200);
  await ui.remove(b.name).click();
  await expect(ui.lines).toHaveCount(1);
  for (let index = 0; index < 3; index += 1) {
    await cartApi(api).quote([{ productId: a.id, quantity: 99 }, { productId: b.id, quantity: 99 }]);
  }
  expect(tableFingerprints(sessionTables), 'no stock deduction or other row change').toEqual(before);
});

test.describe('R-3 no duplicate add', () => {
  test('R-3 three identical quote replays return identical bodies and change nothing', t6(), async ({ actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Replay ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} replay`, '30.00');
    const before = tableFingerprints(sessionTables);
    const body = { lines: [{ productId: p.id, quantity: 2 }] };
    const bodies: unknown[] = [];
    for (let index = 0; index < 3; index += 1) {
      const response = await cartApi(api).raw(body);
      expect(response.status()).toBe(200);
      bodies.push(await response.json());
    }
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(tableFingerprints(sessionTables)).toEqual(before);
  });

  test('R-3 a real double-click on Add leaves quantity 1, because the stepper centre is the count', t6(),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Double ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} double`, '30.00');
      await openStorefront(page, `/categories/${category.id}`);
      const controls = cardCart(storefront(page).card(p.name), p.name);
      await expect(controls.add).toBeVisible();
      await controls.add.dblclick();
      await expect.poll(controls.count).toBe(1);
      await settle(page);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
      expect(await controls.count()).toBe(1);
    });

  test('R-3 a quote that fails once and then succeeds leaves the quantities unchanged', t6('@recovery'),
    async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Retry ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} retry`, '30.00');
      await openStorefront(page, `/products/${p.id}`);
      await addFromProductPage(page, p.name, 3);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 3 });
      await failQuote(page, 1);
      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.tryAgain).toBeVisible();
      const retried = quoteResponseWhere(page);
      await ui.tryAgain.click();
      expect((await retried).status()).toBe(200);
      await expect(ui.line(p.name)).toContainText(taka('90.00'));
      await expect.poll(() => ui.count(p.name)).toBe(3);
      expect(await storedQuantities(page)).toEqual({ [p.id]: 3 });
    });
});

test('R-4 the guest cart never leaks across tabs or the server; sign-in moves it to the account, expiry keeps it',
  t6('@security', '@cross-03-23', '@cross-23-24', '@cross-23-25'), async ({ page, actors, request, playwright }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Leak ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} leak`, '30.00');
    const customer = await registerThroughApi(request);
    const cartRows = cartTableCounts();
    // Ticket 25: compared before and after (delta 0), never against 0: every spec of a run shares one schema.
    const orderRows = orderTableCounts();
    const addOnCategory = async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p.name), p.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
    };
    const searchSomething = async () => {
      await openSearch(page, '/search');
      const text = word();
      await searchFor(page, text);
      await settle(page);
      expect(await storedSearch(page)).toMatchObject({ q: text });
    };
    const accountLink = page.getByRole('banner').locator('a[href="/account"]');

    await test.step('a tab opened separately starts with an empty cart (D1); a guest writes no cart row or cookie', async () => {
      await addOnCategory();
      await openCart(page);
      await expect(cartUi(page).lines).toHaveCount(1);
      const other = await page.context().newPage();
      try {
        await openStorefront(other, '/');
        await expectHeaderCount(other, 0);
        expect(await storedCart(other)).toBeNull();
      } finally {
        await other.close();
      }
      expect(cartTableCounts(), 'the guest journey wrote no account-cart row (Ticket 24 R-4)').toEqual(cartRows);
      expect(orderTableCounts(), 'the guest journey wrote no Order, line or outbox row (Ticket 25)').toEqual(orderRows);
      const names = (await page.context().cookies()).map((cookie) => cookie.name);
      expect(names.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
    });

    await test.step('signing in moves the guest cart into the account; signing out leaves an empty guest cart (D4, 24 P3)', async () => {
      await signInWithCart(page, customer);
      await expectNoGuestCart(page);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[p.id, 1]], merges: 1 });
      await openStorefront(page, '/');
      await expectHeaderCount(page, 1);
      // The account cart belongs to the session, not the tab: a separately opened tab shows it too.
      const other = await page.context().newPage();
      try {
        await openStorefront(other, '/');
        await expectHeaderCount(other, 1);
        expect(await storedCart(other), 'and stores nothing').toBeNull();
      } finally {
        await other.close();
      }
      await searchSomething();
      await signOutOfAccount(page);
      await expectHeaderCount(page, 0);
      expect(await storedCart(page), 'sign-out leaves no guest cart').toBeNull();
      expect(await storedSearch(page), 'sign-out clears the search').toBeNull();
      expect(storedAccountCart(customer.username).lines, 'sign-out keeps the account cart').toEqual([[p.id, 1]]);
    });

    await test.step('a session revoked elsewhere fails its restore with 401; unmerged guest lines stay, the search goes', async () => {
      // A failed merge is the one state in which a signed-in tab still holds guest lines (Ticket 24 E5).
      await addOnCategory();
      const outage = await failMerge(page);
      await signIn(page, customer.username, customer.password);
      await expect(page).toHaveURL('/account');
      await expect.poll(outage.failed).toBeGreaterThanOrEqual(1);
      await searchSomething();
      expect(await storedQuantities(page), 'a failed merge keeps the guest lines').toEqual({ [p.id]: 1 });
      // The account link renders only after the session restore finished, so MW_REFRESH is no longer being rotated.
      await expect(accountLink).toBeVisible();
      const cookies = (await page.context().cookies(`${apiUrl}/api/auth/refresh`)).filter(({ name }) => name === 'MW_REFRESH');
      expect(cookies).toHaveLength(1);
      const other = await playwright.request.newContext({ baseURL: apiUrl, storageState: { cookies, origins: [] } });
      try {
        const { csrfToken } = await (await other.get('/api/auth/csrf')).json() as { csrfToken: string };
        expect((await other.post('/api/auth/logout', { headers: { 'X-XSRF-TOKEN': csrfToken } })).status()).toBe(204);
      } finally {
        await other.dispose();
      }
      await outage.stop();
      const refresh = page.waitForResponse((response) => response.url() === `${apiUrl}/api/auth/refresh`
        && response.request().method() === 'POST');
      await page.reload();
      expect((await refresh).status(), 'the browser still presents its revoked cookie').toBe(401);
      await expect.poll(() => storedSearch(page), 'expiry clears the search').toBeNull();
      expect(await storedQuantities(page), 'expiry keeps the guest cart').toEqual({ [p.id]: 1 });
      await expectHeaderCount(page, 1);
      expect(storedAccountCart(customer.username), 'nothing was merged for the ended session')
        .toEqual({ lines: [[p.id, 1]], merges: 1 });
    });

    await test.step('a session that ends mid-visit sends the visitor to sign in and hides the account cart', async () => {
      await signInWithCart(page, customer);
      await expectNoGuestCart(page);
      expect(storedAccountCart(customer.username), 'the kept guest line merged at the next sign-in')
        .toEqual({ lines: [[p.id, 2]], merges: 2 });
      await openStorefront(page, '/');
      await expectHeaderCount(page, 1);
      // Wait for the restore's refresh to finish before logging out, or the two race over MW_REFRESH.
      await expect(accountLink).toBeVisible();
      const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
      expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status())
        .toBe(204);
      await accountLink.click();
      await expect(page).toHaveURL('/sign-in');
      await expect(page.getByRole('status').filter({ hasText: 'Your session has expired. Please sign in again.' }))
        .toBeVisible();
      expect(await storedCart(page), 'the account cart is never copied into the tab').toBeNull();
      // /sign-in renders AuthHeader, which has no cart link (plan §4.6); check the count back on the storefront.
      await openStorefront(page, '/');
      await expectHeaderCount(page, 0);
      await openCart(page);
      await expect(cartUi(page).empty, 'a visitor without a session sees an empty guest cart').toBeVisible();
    });

    await test.step('the only cart state on the server is this Customer\'s account cart', async () => {
      const names = (await page.context().cookies()).map((cookie) => cookie.name);
      expect(names.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[p.id, 2]], merges: 2 });
      expect(cartTableCounts(), 'no other row was written').toEqual({ lines: cartRows.lines + 1, merges: cartRows.merges + 2 });
    });
  });

test('R-5 tampered storage: client prices are ignored, bad lines dropped and an unknown id shown as unavailable',
  t6('@security'), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Tamper ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} tampered`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} greedy`, '40.00');
    const unknown = '0f0e0d0c-0b0a-4908-8706-050403020100';
    const unknownName = `${word()} vanished`;
    await openStorefront(page, '/');
    await writeStoredCart(page, {
      v: 1,
      lines: [
        { productId: a.id, quantity: 1, seenPrice: '30.00', name: a.name, saleUnit: 'Strip of 10 tablets', price: '0.01' },
        { productId: b.id, quantity: 500, seenPrice: '40.00', name: b.name, saleUnit: 'Strip of 10 tablets' },
        { productId: `not-a-uuid-${word()}`, quantity: 1, seenPrice: '1.00', name: 'Bad id', saleUnit: 'Strip of 10 tablets' },
        { productId: unknown, quantity: 2, seenPrice: '5.00', name: unknownName, saleUnit: 'Bottle of 100 ml' },
      ],
    });
    await page.reload();
    const quotes = recordQuotes(page);
    const ui = cartUi(page);
    const priced = quoteResponseWhere(page);
    await openCart(page);
    const response = await priced;
    expect(quoteBody(response.request()), 'only the valid lines, without any price').toEqual({
      lines: [{ productId: a.id, quantity: 1 }, { productId: unknown, quantity: 2 }],
    });
    await expect(ui.lines).toHaveCount(2);
    await expect(ui.line(a.name)).toContainText(taka('30.00'));
    await expect(ui.main).not.toContainText(taka('0.01'));
    await expect(ui.line(b.name), 'a quantity of 500 is dropped').toHaveCount(0);
    await expect(ui.unavailable(unknownName)).toBeVisible();
    await expect(ui.line(unknownName)).toContainText('Bottle of 100 ml');
    for (const quote of quotes) expect(JSON.stringify(quote.body)).not.toContain('"price"');

    const changed = quoteResponseWhere(page);
    await ui.increase(a.name).click();
    await changed;
    await expect.poll(async () => (await storedCart(page))?.lines.map((line) => line.productId)).toEqual([a.id, unknown]);
    const raw = await page.evaluate(() => sessionStorage.getItem('mediwish.cart'));
    expect(raw, 'the cleaned value is saved at the next change').not.toContain('"price"');
    expect(raw).not.toContain('not-a-uuid');
    expect(await stepperCount(ui.line(a.name))).toBe(2);
  });
