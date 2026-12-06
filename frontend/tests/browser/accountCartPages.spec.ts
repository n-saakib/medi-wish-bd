import type { Page } from '@playwright/test';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, accountCartUi, addFromCard, addFromProductPage, cardCart, cartCopy, cartQuantities,
  cartResponseWhere, cartStorageKey, cartUi, deactivateProduct, expectAccountCartShows, expectHeaderCount, expectNoGuestCart,
  isCartMerge, isCartRead, isLineCommand, isSeenPrices, mergeNoticeKey, openCart, productCart, recordAccountCart, repriceProduct, reservationWords,
  loadWithAccountCart, returnToTab,
  seedCartProduct, signInWithCart, signOutOfAccount, storedAccountCart, storedCart, storedMergeId, storedQuantities, storedRaw,
  summaryRow, test, watchStorageWrites, webStorageText, type AccountCart,
} from './cartSupport';
import { cartCheckout, expectCartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import { setAccountState } from './profileSupport';
import { copyText, openSearch, searchResponse, searchUi, seedSearchCatalog, typeQuery, word } from './searchSupport';
import { lowerUuid, openStorefront, publicCatalog, storefront, taka } from './storefrontSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 24 T5 page specs (E2E-24-01…06, 08): the account cart and the guest-cart merge against the real jar,
 * PostgreSQL and the built Next server. Each test creates its own Customer and Products (names start with a `word()`);
 * no Product id, name, merge id or request body is written to a title or log. The test API issues 10-second access
 * tokens, so no test counts raw requests: `recordAccountCart` leaves the `401` attempts out.
 *
 * Written test-first. Before the feature each test fails at its first positive control: the cart routes answer the
 * deny-by-default code (so seeding through `accountCartApi` fails), or signing in leaves the guest cart in storage.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t24', '@t24-T5', '@t24-ui', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

test.describe('E2E-24-01 the guest cart merges once into the account cart', () => {
  test('E2E-24-01 sign-in adds the guest lines to the account cart, empties guest storage and replays without doubling',
    t5('@cross-23-24', '@cross-03-24', '@cross-15-24', '@cross-16-24', '@cross-24-25'), async ({ page, actors, api, browser }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Merge ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
      await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
      const upload = await uploadImage(api, admin, a.id, validPng(), { altText: `Front of ${a.name}` });
      expect(upload.status(), 'image upload').toBe(201);
      const imageId = (await upload.json() as { id: string }).id;
      const b = await seedCartProduct(admin, category.id, `${word()} Amoxil`, '135.00');
      const c = await seedCartProduct(admin, category.id, `${word()} Glucosense`, '1150.00', null,
        { saleUnit: 'Box of 50 strips' });
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 1 }, { productId: c.id, quantity: 1 }]);
      const calls = recordAccountCart(page);

      await test.step('a guest fills the tab cart from two surfaces; no account-cart request is sent', async () => {
        await openStorefront(page, `/products/${a.id}`);
        await addFromProductPage(page, a.name, 2);
        await expect(productCart(page, a.name).message(cartCopy.added)).toBeVisible();
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(b.name), b.name);
        await expectHeaderCount(page, 2);
        await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [b.id]: 1 });
        const stored = (await storedCart(page))!;
        expect(stored.v, 'the guest cart is stored as v2 (E3)').toBe(2);
        expect(stored.mergeId, 'with a merge id (E2)').toMatch(lowerUuid);
        expect(calls.calls, 'a signed-out visitor sends no account-cart request (V7)').toEqual([]);
      });

      const mergeId = (await storedMergeId(page))!;
      const guestLines = [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }];
      const merged = await (await signInWithCart(page, customer)).json() as AccountCart;

      await test.step('exactly one merge carries the stored merge id and only productId and quantity', async () => {
        await expectNoGuestCart(page);
        expect(calls.merges().map((call) => call.body)).toEqual([{ mergeId, lines: guestLines }]);
        expect(merged.merge).toEqual({ mergeId, replayed: false, merged: [a.id, b.id], capped: [], notMerged: [] });
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3], [c.id, 1], [b.id, 1]], merges: 1 });
      });

      const server = await account.get();
      await test.step('/cart shows the account lines first, then the new guest line, with the API totals', async () => {
        expect(cartQuantities(server), 'account order, then guest order (4.4)').toEqual([[a.id, 3], [c.id, 1], [b.id, 1]]);
        expect(server.cart.pricedOn).toBe(dhakaToday());
        expect(server.cart.summary).toEqual({ items: '1366.00', saving: '9.00', availableLines: 3, unavailableLines: 0 });
        await openCart(page);
        await expectAccountCartShows(page, server);
        // Ticket 25 (plan 7.1): Delivery, Total and the Checkout link, the same for an account as for a guest.
        await expectCartCheckout(page, server.cart.summary.items);
        const ui = cartUi(page);
        await expect(accountCartUi(page).mergeNotices, 'a clean merge shows nothing (E12)').toHaveCount(0);
        expect(await storedRaw(page, mergeNoticeKey), 'and keeps no notice').toBeNull();
        await expect(ui.lineLink(a.name)).toHaveAttribute('href', `/products/${a.id}`);
        await expect(ui.lineImage(a.name)).toHaveAttribute('src', new RegExp(imageId));
        await expect(ui.lineImage(a.name)).toHaveAttribute('alt', `Front of ${a.name}`);
        await expectHeaderCount(page, 3);
        await expect(accountCartUi(page).signInLink, 'no sign-in prompt while signed in').toHaveCount(0);
      });

      await test.step('replaying the recorded merge with the Customer\'s token changes nothing', async () => {
        const replay = await account.merge(mergeId, guestLines);
        expect(replay.merge).toEqual({ mergeId, replayed: true, merged: [a.id, b.id], capped: [], notMerged: [] });
        expect(cartQuantities(replay)).toEqual(cartQuantities(server));
        const other = await account.merge(mergeId, [{ productId: c.id, quantity: 9 }]);
        expect(other.merge, 'the same id with other lines is still a replay').toMatchObject({ replayed: true, merged: [a.id, b.id] });
        expect(cartQuantities(other)).toEqual(cartQuantities(server));
        expect(storedAccountCart(customer.username).merges).toBe(1);
      });

      await test.step('a reload shows the same cart and sends no second merge', async () => {
        await page.reload();
        await expectAccountCartShows(page, server);
        await expectHeaderCount(page, 3);
        await expectNoGuestCart(page);
        expect(calls.merges(), 'still one merge').toHaveLength(1);
      });

      await test.step('another browser that signs in sees the same cart', async () => {
        const context = await browser.newContext({ baseURL: frontendUrl });
        try {
          const second = await context.newPage();
          const seen = recordAccountCart(second);
          await signInWithCart(second, customer);
          await openCart(second);
          await expectAccountCartShows(second, server);
          expect(await storedRaw(second, cartStorageKey), 'the other browser stores no cart').toBeNull();
          expect(seen.merges(), 'nothing to merge there').toEqual([]);
        } finally {
          await context.close();
        }
      });
    });
});

test.describe('E2E-24-02 the account cart on every purchasing surface', () => {
  test('E2E-24-02 signed in, Add and the steppers read and write the account cart; nothing is written to web storage',
    t5('@cross-17-24', '@cross-18-24', '@cross-19-24'), async ({ page, actors, api, browser }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      await resetOffers(admin);
      const category = await createCategory(admin, `Surfaces ${token()}`);
      const h = await seedCartProduct(admin, category.id, `${word()} offer`, '50.00');
      await discountApi(admin).create(discountDraft('PRODUCT', h.id, { kind: 'PERCENTAGE', value: '10' }));
      const l = await seedCartProduct(admin, category.id, `${word()} listed`, '30.00');
      const searchWord = word();
      const f = await seedCartProduct(admin, category.id, `${searchWord} found`, '40.00');
      const d = await seedCartProduct(admin, category.id, `${word()} detail`, '20.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      const writes = await watchStorageWrites(page);
      const calls = recordAccountCart(page);
      await signInWithCart(page, customer);
      expect(cartQuantities(await account.get()), 'a new account has an empty cart').toEqual([]);

      const surfaces: [string, () => Promise<void>, () => ReturnType<typeof cardCart>, string][] = [
        ['home', async () => { await openStorefront(page, '/'); }, () => cardCart(homeOffers(page).card(h.name), h.name), h.id],
        ['category', async () => { await openStorefront(page, `/categories/${category.id}`); },
          () => cardCart(storefront(page).card(l.name), l.name), l.id],
        ['search', async () => { await openSearch(page, '/search'); await searchFor(page, searchWord); },
          () => cardCart(searchUi(page).card(f.name), f.name), f.id],
      ];
      const expected: Record<string, number> = {};
      for (const [surface, open, controls, id] of surfaces) {
        await loadWithAccountCart(page, open);
        await expect(controls().add, `${surface}: Add once the account cart has loaded`).toBeEnabled();
        await controls().add.click();
        await expect(controls().increase, `${surface}: focus moves to Increase`).toBeFocused();
        await expect.poll(controls().count, `${surface}: the card becomes a stepper`).toBe(1);
        expected[id] = 1;
        await expect.poll(account.quantities, `${surface}: the line is on the server`).toEqual(expected);
        // A full page load (the search surface needs its query typed again), so the stepper can only come from the server.
        await open();
        await expect.poll(controls().count, `${surface}: the stepper comes from the account cart after a new page load`).toBe(1);
        await expect(controls().add).toHaveCount(0);
      }

      await test.step('the Product page adds the absolute sum to an existing line', async () => {
        await loadWithAccountCart(page, () => openStorefront(page, `/products/${d.id}`));
        const form = productCart(page, d.name);
        await expect(form.add, 'Add to cart once the account cart has loaded').toBeEnabled();
        // The row commits before the answer arrives, so wait for this answer before watching for the next command.
        const first = cartResponseWhere(page, isLineCommand);
        await addFromProductPage(page, d.name, 2);
        expect((await first).request().postDataJSON()).toEqual({ quantity: 2 });
        await expect(form.message(cartCopy.added)).toBeVisible();
        await expect.poll(account.quantities).toEqual({ ...expected, [d.id]: 2 });
        const summed = cartResponseWhere(page, isLineCommand);
        await addFromProductPage(page, d.name, 3);
        expect((await summed).request().postDataJSON(), 'an absolute quantity, never an increment (E6)').toEqual({ quantity: 5 });
        await expect.poll(account.quantities).toEqual({ ...expected, [d.id]: 5 });
        await expectHeaderCount(page, 4);
      });

      await test.step('quantity edits and Remove on /cart persist across a reload and in another browser', async () => {
        const ui = cartUi(page);
        await openCart(page);
        await expectAccountCartShows(page, await account.get());
        await ui.increase(l.name).click();
        await ui.increase(l.name).click();
        await expect.poll(() => ui.count(l.name)).toBe(3);
        await ui.remove(f.name).click();
        await expect(ui.line(f.name)).toHaveCount(0);
        const final = { [h.id]: 1, [l.id]: 3, [d.id]: 5 };
        await expect.poll(account.quantities).toEqual(final);
        const server = await account.get();
        await expect(ui.busy, 'the pending state ends').toHaveCount(0);
        await expectAccountCartShows(page, server);
        await page.reload();
        await expectAccountCartShows(page, server);
        await expectHeaderCount(page, 3);

        const context = await browser.newContext({ baseURL: frontendUrl });
        try {
          const second = await context.newPage();
          await signInWithCart(second, customer);
          await openCart(second);
          await expectAccountCartShows(second, server);
        } finally {
          await context.close();
        }
      });

      await test.step('every line command names only a quantity; web storage never held the account cart', async () => {
        for (const call of calls.applied('PUT').filter((entry) => entry.path !== accountCartPaths.seenPrices)) {
          expect(Object.keys(call.body ?? {}), 'a line command body').toEqual(['quantity']);
        }
        expect(calls.merges(), 'nothing was merged').toEqual([]);
        expect(writes.filter((write) => write.key === cartStorageKey || write.key === mergeNoticeKey),
          'no cart key is written while signed in (E1)').toEqual([]);
        const stored = await webStorageText(page);
        for (const product of [h, l, f, d]) expect(stored.includes(product.id), 'no line in web storage').toBe(false);
      });
    });
});

test.describe('E2E-24-03 sign-out and signing in again', () => {
  test('E2E-24-03 sign-out leaves an empty guest cart; signing in again merges nothing; a new guest cart merges by sum',
    t5('@cross-03-24', '@cross-23-24'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Again ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} kept`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} later`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      const calls = recordAccountCart(page);
      const ui = cartUi(page);
      const more = accountCartUi(page);

      await signInWithCart(page, customer);
      await openStorefront(page, '/');
      await expectHeaderCount(page, 1);

      await test.step('sign-out: header 0, /cart empty, no guest storage, the account cart untouched (P3)', async () => {
        await signOutOfAccount(page);
        await expectHeaderCount(page, 0);
        expect(await storedCart(page)).toBeNull();
        await openCart(page);
        await expect(ui.empty).toBeVisible();
        await expect(ui.lines).toHaveCount(0);
        expect(await account.quantities()).toEqual({ [a.id]: 2 });
      });

      await test.step('signing in again shows the account cart and sends no merge', async () => {
        await signInWithCart(page, customer);
        await openCart(page);
        await expect.poll(() => ui.count(a.name)).toBe(2);
        await expectHeaderCount(page, 1);
        expect(calls.merges(), 'nothing to merge').toEqual([]);
        expect(await account.quantities()).toEqual({ [a.id]: 2 });
        await expect(more.signInLink, 'no prompt while signed in').toHaveCount(0);
      });

      await test.step('a guest sees "Sign in to save your cart" under the summary', async () => {
        await signOutOfAccount(page);
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(a.name), a.name);
        await addFromCard(storefront(page).card(b.name), b.name);
        await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
        await openCart(page);
        await expect(ui.lines).toHaveCount(2);
        await expect(more.signInToSave).toBeVisible();
        await expect(more.signInLink).toHaveAttribute('href', '/sign-in');
        const items = await ui.summary.getByText(cartCopy.items, { exact: true }).boundingBox();
        const link = await more.signInLink.boundingBox();
        expect(link!.y, 'the prompt is under the summary rows').toBeGreaterThanOrEqual(items!.y + items!.height - 1);
        await more.signInLink.click();
        await expect(page).toHaveURL('/sign-in');
        expect(await storedQuantities(page), 'opening sign-in keeps the guest cart').toEqual({ [a.id]: 1, [b.id]: 1 });
      });

      await test.step('the cart built after sign-out merges on the next sign-in, summing the shared Product (P1)', async () => {
        await signInWithCart(page, customer);
        await expectNoGuestCart(page);
        expect(calls.merges()).toHaveLength(1);
        expect(cartQuantities(await account.get())).toEqual([[a.id, 3], [b.id, 1]]);
        await openCart(page);
        await expect.poll(() => ui.count(a.name)).toBe(3);
        await expect.poll(() => ui.count(b.name)).toBe(1);
        await expect(more.mergeNotices, 'a sum below 99 is not announced').toHaveCount(0);
      });
    });
});

test.describe('E2E-24-04 merge conflicts are shown, never hidden', () => {
  test('E2E-24-04 a capped line, an unavailable Product and a full cart are each named; nothing is substituted',
    t5('@cross-23-24', '@cross-14-24'), async ({ page, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Conflict ${token()}`);
      const c = await seedCartProduct(admin, category.id, `${word()} capped`, '10.00', null, { saleUnit: 'Box of 50 strips' });
      const gone = await seedCartProduct(admin, category.id, `${word()} retired`, '20.00');
      const twin = await seedCartProduct(admin, category.id, `${word()} twin`, '20.00', null, { genericName: gone.genericName });
      const fits = await seedCartProduct(admin, category.id, `${word()} fits`, '30.00');
      const extra = await seedCartProduct(admin, category.id, `${word()} extra`, '40.00');
      const filler = await createCategory(admin, `Filler ${token()}`);
      expect(seedSearchCatalog(filler.id, word(), 48)).toBe(48);
      const catalog = publicCatalog(api);
      const fillers = [...(await catalog.categoryPage(filler.id, 0)).items, ...(await catalog.categoryPage(filler.id, 1)).items];
      expect(fillers).toHaveLength(48);
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: c.id, quantity: 98 }, ...fillers.map((card) => ({ productId: card.id, quantity: 1 }))]);
      expect((await account.get()).cart.lines, '49 account lines before the merge').toHaveLength(49);

      await openStorefront(page, `/products/${c.id}`);
      await addFromProductPage(page, c.name, 5);
      await openStorefront(page, `/categories/${category.id}`);
      for (const product of [gone, fits, extra]) await addFromCard(storefront(page).card(product.name), product.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [c.id]: 5, [gone.id]: 1, [fits.id]: 1, [extra.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      await deactivateProduct(admin, gone.id);

      const merged = await (await signInWithCart(page, customer)).json() as AccountCart;
      expect(merged.merge).toEqual({
        mergeId, replayed: false, merged: [c.id, fits.id], capped: [c.id],
        notMerged: [{ productId: gone.id, reason: 'UNAVAILABLE' }, { productId: extra.id, reason: 'CART_FULL' }],
      });
      await expectNoGuestCart(page);
      const server = await account.get();
      const quantities = Object.fromEntries(cartQuantities(server));
      expect(server.cart.lines).toHaveLength(50);
      expect([quantities[c.id], quantities[fits.id]]).toEqual([99, 1]);
      for (const absent of [gone, extra, twin]) expect(quantities[absent.id], 'not saved anywhere').toBeUndefined();

      await test.step('the notice survives a reload before /cart is first opened (E12)', async () => {
        await openStorefront(page, '/');
        await loadWithAccountCart(page, () => page.reload());
        await expectHeaderCount(page, 50);
        expect(await storedRaw(page, mergeNoticeKey), 'the outcome is kept for /cart').not.toBeNull();
      });

      const ui = cartUi(page);
      const more = accountCartUi(page);
      await test.step('/cart names each conflict with the name the guest tab had', async () => {
        await openCart(page);
        await expect(more.mergeCapped('Box of 50 strips', c.name)).toBeVisible();
        await expect(more.mergeUnavailable(gone.name)).toBeVisible();
        await expect(more.mergeFull(extra.name)).toBeVisible();
        await expect(more.mergeNotices).toHaveCount(3);
        await expect(ui.lines).toHaveCount(50);
        await expect.poll(() => ui.count(c.name)).toBe(99);
        await expect(ui.increase(c.name)).toBeDisabled();
        await expect.poll(() => ui.count(fits.name)).toBe(1);
        for (const absent of [gone, extra, twin]) await expect(ui.line(absent.name), 'no line and no substitute').toHaveCount(0);
        await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, server.cart.summary.items));
        await expect(more.mergeFailed).toHaveCount(0);
        await expect(more.notices, 'no notice speaks of stock, reservation or holding').not.toContainText(reservationWords);
        for (const notice of await more.mergeNotices.all()) {
          await expect(notice, 'a merge notice uses the warn alert markup').toHaveClass(/alert-warn/);
        }
      });

      await test.step('the notices are gone after the Customer leaves /cart', async () => {
        await ui.lineLink(c.name).click();
        await expect(page).toHaveURL(`/products/${c.id}`);
        await ui.headerLink.click();
        await expect(page).toHaveURL('/cart');
        await expect.poll(() => ui.count(c.name)).toBe(99);
        await expect(more.mergeNotices).toHaveCount(0);
        expect(await storedRaw(page, mergeNoticeKey)).toBeNull();
        expect(cartQuantities(await account.get()), 'reading the notice changed nothing').toEqual(cartQuantities(server));
      });
    });
});

test.describe('E2E-24-05 current prices and availability', () => {
  test('E2E-24-05 a staff price change is announced once across reloads; a deactivated Product can only be removed',
    t5('@cross-14-24', '@cross-16-24'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Reprice ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
      const b = await seedCartProduct(admin, category.id, `${word()} leaving`, '135.00', null, { saleUnit: 'Box of 50 strips' });
      const twin = await seedCartProduct(admin, category.id, `${word()} twin`, '135.00', null, { genericName: b.genericName });
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      expect((await account.seed([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }])).seenPrices,
        'a new line has no seen price').toEqual([]);
      const calls = recordAccountCart(page);
      const ui = cartUi(page);

      await test.step('the first view shows no notice and records the shown prices on the server (E10)', async () => {
        await signInWithCart(page, customer);
        await openCart(page);
        await expectAccountCartShows(page, await account.get());
        await expect(ui.notices).toHaveCount(0);
        await expect.poll(async () => (await account.get()).seenPrices).toEqual([
          { productId: a.id, price: '30.00' }, { productId: b.id, price: '135.00' },
        ]);
        for (const call of calls.applied('PUT', accountCartPaths.seenPrices)) {
          expect(call.body, 'the browser never sends a price').toBeNull();
        }
      });

      await test.step('a price change shows the new and old price and totals equal to the API', async () => {
        await repriceProduct(admin, a.id, '40.00', '45.00');
        const acknowledged = cartResponseWhere(page, isSeenPrices);
        await page.reload();
        await expect(ui.notice(a.name, '40.00', '30.00')).toBeVisible();
        await expect(ui.notices).toHaveCount(1);
        const server = await account.get();
        expect(server.cart.lines[0].lineTotal).toBe('80.00');
        await expectAccountCartShows(page, server);
        expect((await acknowledged).status(), 'the new price is acknowledged').toBe(200);
        await expect(ui.notice(a.name, '40.00', '30.00'), 'the notice stays for the visit (D5)').toBeVisible();
        await expect.poll(async () => (await account.get()).seenPrices[0]).toEqual({ productId: a.id, price: '40.00' });
      });

      await test.step('after it was seen, a reload shows no notice', async () => {
        await page.reload();
        await expect.poll(() => ui.count(a.name)).toBe(2);
        await expect(ui.line(a.name)).toContainText(taka('40.00'));
        await expect(ui.notices).toHaveCount(0);
      });

      await test.step('a deactivated Product keeps its known name, offers only Remove and leaves the totals', async () => {
        await deactivateProduct(admin, b.id);
        const reloaded = cartResponseWhere(page, isCartRead);
        await returnToTab(page);
        expect((await reloaded).status(), 'returning to the tab reloads the account cart (E11)').toBe(200);
        await expect(ui.unavailable(b.name)).toBeVisible();
        await expect(ui.lineLink(b.name), 'an unavailable name is not a link').toHaveCount(0);
        await expect(ui.line(b.name).getByRole('button')).toHaveCount(1);
        await expect(ui.line(b.name)).not.toContainText('৳');
        await expect(ui.line(twin.name), 'no substitute is offered').toHaveCount(0);
        await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, '80.00'));
        const server = await account.get();
        expect(server.cart.summary).toMatchObject({ items: '80.00', availableLines: 1, unavailableLines: 1 });
        expect(server.cart.lines[1]).toEqual({
          productId: b.id, quantity: 1, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
        });
        await expectHeaderCount(page, 2);
      });

      await test.step('after a reload the browser has no name for it, and Remove deletes the line on the server', async () => {
        await page.reload();
        await expect(ui.unavailable(cartCopy.unknownProduct)).toBeVisible();
        await expect(ui.main, 'no stale name from storage').not.toContainText(b.name);
        await expect(ui.lines).toHaveCount(2);
        await ui.remove(cartCopy.unknownProduct).click();
        await expect(ui.lines).toHaveCount(1);
        await expect.poll(account.quantities).toEqual({ [a.id]: 2 });
        await expectHeaderCount(page, 1);
      });
    });

  test('E2E-24-05 a guest line whose price changed before sign-in shows the price notice after the merge',
    t5('@cross-23-24', '@cross-14-24'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Before ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} moved`, '50.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p.name), p.name);
      await expect.poll(async () => (await storedCart(page))?.lines[0]?.seenPrice).toBe('50.00');
      await repriceProduct(admin, p.id, '60.00');

      await signInWithCart(page, customer);
      await expectNoGuestCart(page);
      const ui = cartUi(page);
      await openCart(page);
      await expect(ui.notice(p.name, '60.00', '50.00')).toBeVisible();
      await expect(ui.line(p.name)).toContainText(taka('60.00'));
      await expectAccountCartShows(page, await account.get());
      await expect.poll(async () => (await account.get()).seenPrices).toEqual([{ productId: p.id, price: '60.00' }]);

      await page.reload();
      await expect.poll(() => ui.count(p.name)).toBe(1);
      await expect(ui.notices, 'the notice was shown once').toHaveCount(0);
    });
});

test.describe('E2E-24-06 registration', () => {
  test('E2E-24-06 registering through the form with a guest cart puts its lines in the new account',
    t5('@cross-02-24', '@cross-23-24'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Join ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} first`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} second`, '135.00');
      const calls = recordAccountCart(page);
      await openStorefront(page, `/products/${a.id}`);
      await addFromProductPage(page, a.name, 2);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [b.id]: 1 });
      const mergeId = (await storedMergeId(page))!;

      const customer = syntheticCustomer();
      await register(page, customer);
      await expectNoGuestCart(page);
      expect(calls.merges().map((call) => call.body)).toEqual([
        { mergeId, lines: [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }] },
      ]);
      const account = accountCartApi(api, customer);
      const server = await account.get();
      expect(cartQuantities(server)).toEqual([[a.id, 2], [b.id, 1]]);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2], [b.id, 1]], merges: 1 });
      await openCart(page);
      await expectAccountCartShows(page, server);
      await expectHeaderCount(page, 2);
    });
});

test.describe('E2E-24-08 a closing account can read its cart but not change it', () => {
  test('E2E-24-08 a guest cart is not merged into a closing account; it merges once the account is active again',
    t5('@cross-11-24', '@security', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Closing ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} waiting`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      setAccountState(customer.username, 'CLOSURE_REQUESTED');
      const calls = recordAccountCart(page);
      const ui = cartUi(page);
      const more = accountCartUi(page);

      try {
        await test.step('the merge is refused; the account lines show read-only with the reason in text (P4)', async () => {
          const refused = cartResponseWhere(page, isCartMerge);
          await signInWithCart(page, customer);
          expect((await refused).status(), 'the merge answers 409').toBe(409);
          expect((await (await refused).json() as { code: string }).code).toBe('ACCOUNT_CLOSING');
          await openCart(page);
          await expect(more.closing).toBeVisible();
          await expect(cartCheckout(page).anyCheckoutLink, 'a closing cart offers no Checkout (Ticket 25 plan 7.1)').toHaveCount(0);
          await expect(ui.lines).toHaveCount(1);
          await expect.poll(() => ui.count(a.name)).toBe(2);
          await expect(ui.line(b.name), 'the guest line is not shown as saved').toHaveCount(0);
          for (const control of [ui.increase(a.name), ui.decrease(a.name), ui.remove(a.name)]) {
            await expect(control, 'a closing account cannot change its cart').toBeDisabled();
          }
          await expect(more.mergeFailed, 'a refusal is not a failure to retry').toHaveCount(0);
          await expectHeaderCount(page, 1);
        });

        await test.step('the guest lines stay in the tab and nothing reached the server', async () => {
          expect(await storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
          expect(await storedMergeId(page), 'the selection keeps its merge id').toBe(mergeId);
          expect(storedAccountCart(customer.username), 'no line changed and no merge id recorded')
            .toEqual({ lines: [[a.id, 2]], merges: 0 });
          expect((await account.rawGet()).status(), 'reading still works').toBe(200);
          expect(calls.applied().filter((call) => call.status === 200 && call.method !== 'GET'), 'no write succeeded')
            .toEqual([]);
        });

        await test.step('once the account is active again the same selection merges exactly once', async () => {
          setAccountState(customer.username, 'ACTIVE');
          const merged = cartResponseWhere(page, isCartMerge);
          await page.reload();
          const body = await (await merged).json() as AccountCart;
          expect(body.merge).toMatchObject({ mergeId, replayed: false, merged: [a.id, b.id] });
          await expectNoGuestCart(page);
          await expect.poll(() => ui.count(a.name)).toBe(3);
          await expect(more.closing).toHaveCount(0);
          await expect(ui.increase(a.name)).toBeEnabled();
          expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3], [b.id, 1]], merges: 1 });
        });
      } finally {
        setAccountState(customer.username, 'ACTIVE');
      }
    });

  test('E2E-24-08 a closing account without a guest cart is read-only on first opening /cart, before any refused write',
    t5('@cross-11-24', '@security', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Direct ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} kept`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} untouched`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      setAccountState(customer.username, 'CLOSURE_REQUESTED');
      const calls = recordAccountCart(page);
      const ui = cartUi(page);
      const more = accountCartUi(page);

      try {
        await test.step('the read says CLOSURE_REQUESTED; the alert and disabled controls show at once', async () => {
          const read = cartResponseWhere(page, isCartRead);
          await signInWithCart(page, customer);
          const body = await (await read).json() as AccountCart;
          expect(body.accountState, 'the cart read carries the account state').toBe('CLOSURE_REQUESTED');
          await openCart(page);
          await expect(more.closing).toBeVisible();
          await expect(cartCheckout(page).anyCheckoutLink, 'a closing cart offers no Checkout (Ticket 25 plan 7.1)').toHaveCount(0);
          await expect.poll(() => ui.count(a.name)).toBe(2);
          for (const control of [ui.increase(a.name), ui.decrease(a.name), ui.remove(a.name)]) {
            await expect(control, 'read-only before any press').toBeDisabled();
          }
          await ui.increase(a.name).click({ force: true });
          await expect.poll(() => ui.count(a.name), 'a press changes nothing').toBe(2);
        });

        await test.step('Add on a card shows the reason without sending a command', async () => {
          await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
          const card = storefront(page).card(b.name);
          const controls = cardCart(card, b.name);
          await controls.add.click();
          await expect(card).toContainText(copyText(cartCopy.closing));
          await expect(controls.stepper).toHaveCount(0);
        });

        expect(calls.applied().filter((call) => call.method !== 'GET'), 'no write was even attempted').toEqual([]);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2]], merges: 0 });
      } finally {
        setAccountState(customer.username, 'ACTIVE');
      }
    });

  test('E2E-24-08 an account that starts closing mid-visit is refused at the next change, on /cart and on a card',
    t5('@cross-11-24', '@security', '@cross-24-25'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Midway ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} held`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} refused`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      const ui = cartUi(page);
      const more = accountCartUi(page);
      await signInWithCart(page, customer);
      await openCart(page);
      await expect.poll(() => ui.count(a.name)).toBe(2);
      await expect(ui.increase(a.name)).toBeEnabled();
      await expect(cartCheckout(page).checkout, 'positive control: an active cart offers Checkout').toBeVisible();

      setAccountState(customer.username, 'CLOSURE_REQUESTED');
      try {
        await test.step('+ on /cart is refused: the reason shows, the quantity returns to the server value', async () => {
          const refused = cartResponseWhere(page, isLineCommand);
          await ui.increase(a.name).click();
          expect((await refused).status()).toBe(409);
          await expect(more.closing).toBeVisible();
          await expect(cartCheckout(page).anyCheckoutLink, 'a closing cart offers no Checkout (Ticket 25 plan 7.1)').toHaveCount(0);
          await expect.poll(() => ui.count(a.name), 'the optimistic change is undone').toBe(2);
          for (const control of [ui.increase(a.name), ui.decrease(a.name), ui.remove(a.name)]) {
            await expect(control).toBeDisabled();
          }
          await expect(ui.busy).toHaveCount(0);
          await expect(more.updateFailed, 'a refusal is not shown as a failure').toHaveCount(0);
        });

        // A new page load reads CLOSURE_REQUESTED, so the card and the Product page refuse in the browser without a 409.
        await test.step('after a new page load, Add on a card shows the reason under the control; the card stays Add', async () => {
          await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
          const card = storefront(page).card(b.name);
          const controls = cardCart(card, b.name);
          await expect(controls.add).toBeEnabled();
          await controls.add.click();
          await expect(card).toContainText(copyText(cartCopy.closing));
          await expect(controls.stepper).toHaveCount(0);
          await expect(controls.add).toBeVisible();
          await expectHeaderCount(page, 1);
        });

        await test.step('the Product page form shows the same reason', async () => {
          await openStorefront(page, `/products/${b.id}`);
          await expect(productCart(page, b.name).add).toBeEnabled();
          await addFromProductPage(page, b.name, 1);
          await expect(page.getByRole('main').getByText(copyText(cartCopy.closing)).first()).toBeVisible();
          await expect(productCart(page, b.name).message(cartCopy.added)).toHaveCount(0);
        });

        expect(storedAccountCart(customer.username), 'the server cart is unchanged').toEqual({ lines: [[a.id, 2]], merges: 0 });
        expect(await storedRaw(page, cartStorageKey), 'a refused add is not kept as a guest line').toBeNull();
        expect((await account.rawGet()).status()).toBe(200);
      } finally {
        setAccountState(customer.username, 'ACTIVE');
      }
    });
});
