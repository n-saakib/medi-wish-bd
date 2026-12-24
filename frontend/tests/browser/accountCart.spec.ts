import type { APIRequestContext, Page } from '@playwright/test';
import { createCategory, expect, token, type ActorKind, type ApiActor } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, accountCartUi, addFromCard, addFromProductPage, cardCart, cartCopy, cartQuantities,
  cartResponseWhere, cartStorageKey, cartTableCounts, cartUi, deactivateProduct, expectAccountCartError,
  expectAccountCartShows, expectHeaderCount, expectNoGuestCart, expectTargets, failMerge, holdAccountCart,
  horizontalOverflow, isCartMerge, isCartRead, isLineCommand, isSeenPrices, loadWithAccountCart, mergeNoticeKey, openCart,
  productCart, recordAccountCart, repriceProduct, reservationWords, returnToTab, seedCartProduct, signInWithCart,
  signOutOfAccount, storedAccountCart, storedCart, storedMergeId, storedQuantities, storedRaw, summaryRow, test,
  watchStorageWrites, webStorageText, writeStoredCart, type AccountCart,
} from './cartSupport';
import { cartCheckout, expectCartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  expectTallTargets, openSearch, searchResponse, searchUi, seedSearchCatalog, settle, storedSearch, typeQuery, word,
} from './searchSupport';
import { lowerUuid, openStorefront, publicCatalog, storefront, taka } from './storefrontSupport';
import { register, registerThroughApi, signIn, syntheticCustomer } from './support';
import { accessTokenLifetimeMs, apiUrl, frontendUrl } from './testApi';

/**
 * The account cart and the guest-cart merge (Ticket 24) against the real jar, PostgreSQL and the built Next server.
 * Each case creates its own Customer and Products (names start with a `word()`); no Product id, name, merge id or request
 * body is written to a title or log. The test API issues 10-second access tokens, so no case counts raw requests:
 * `recordAccountCart` leaves the `401` attempts out. Failures, a closing account and blocked storage are in
 * `accountCartRecovery.spec.ts`.
 */
test.beforeEach(() => assertAwayFromDhakaMidnight());

async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

const accountLink = (page: Page) => page.getByRole('banner').locator('a[href="/account"]');

/** Ends the page's session on the server, as a sign-out elsewhere would; the page still believes it is signed in. */
async function endSessionElsewhere(page: Page): Promise<void> {
  // The account link renders only after the session restore finished, so MW_REFRESH is no longer being rotated.
  await expect(accountLink(page)).toBeVisible();
  const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
  expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status()).toBe(204);
}

test('E2E-24-01 E2E-24-03 E2E-24-06 R-1 a guest cart merges at registration and sign-in, sums once, survives reloads and a token refresh, and sign-out empties the tab',
  { tag: ['@t24', '@t24-T5', '@t24-T6', '@t24-ui', '@regression', '@smoke', '@cross-02-24', '@cross-03-24', '@cross-15-24',
    '@cross-16-24', '@cross-23-24', '@cross-24-25'] },
  async ({ page, actors, api, browser }) => {
    test.setTimeout(240_000);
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
    const customer = syntheticCustomer();
    const account = accountCartApi(api, customer);
    const calls = recordAccountCart(page);
    const ui = cartUi(page);
    const more = accountCartUi(page);
    const firstLines = [{ productId: a.id, quantity: 2 }, { productId: c.id, quantity: 1 }];
    const laterLines = [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }];
    let firstMergeId = '';
    let secondMergeId = '';

    await test.step('registering through the form with a guest cart puts its lines in the new account', async () => {
      const started = Date.now();
      await openStorefront(page, `/products/${a.id}`);
      await addFromProductPage(page, a.name, 2);
      await expect(productCart(page, a.name).message(cartCopy.added)).toBeVisible();
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(c.name), c.name);
      await expectHeaderCount(page, 2);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 2, [c.id]: 1 });
      const stored = (await storedCart(page))!;
      expect(stored.v, 'the guest cart is stored as v2 (E3)').toBe(2);
      expect(stored.mergeId, 'with a merge id (E2)').toMatch(lowerUuid);
      expect(calls.calls, 'a signed-out visitor sends no account-cart request (V7)').toEqual([]);
      firstMergeId = (await storedMergeId(page))!;

      const merge = cartResponseWhere(page, isCartMerge);
      await register(page, customer);
      const merged = await (await merge).json() as AccountCart;
      await expectNoGuestCart(page);
      expect(calls.merges().map((call) => call.body)).toEqual([{ mergeId: firstMergeId, lines: firstLines }]);
      expect(merged.merge).toEqual({ mergeId: firstMergeId, replayed: false, merged: [a.id, c.id], capped: [], notMerged: [] });
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2], [c.id, 1]], merges: 1 });

      const server = await account.get();
      expect(cartQuantities(server)).toEqual([[a.id, 2], [c.id, 1]]);
      await openCart(page);
      await expectAccountCartShows(page, server);
      // Ticket 25 (plan 7.1): Delivery, Total and the Checkout link, the same for an account as for a guest.
      await expectCartCheckout(page, server.cart.summary.items);
      await expect(more.mergeNotices, 'a clean merge shows nothing (E12)').toHaveCount(0);
      expect(await storedRaw(page, mergeNoticeKey), 'and keeps no notice').toBeNull();
      await expect(ui.lineLink(a.name)).toHaveAttribute('href', `/products/${a.id}`);
      await expect(ui.lineImage(a.name)).toHaveAttribute('src', new RegExp(imageId));
      await expect(ui.lineImage(a.name)).toHaveAttribute('alt', `Front of ${a.name}`);
      await expect(ui.line(a.name)).toContainText(taka('27.00'));
      await expect(ui.line(a.name)).toContainText(taka('54.00'));
      await expectHeaderCount(page, 2);
      await expect(more.signInLink, 'no sign-in prompt while signed in').toHaveCount(0);
      await expectAccountCartError(await api.get(`${apiUrl}${accountCartPaths.cart}`), 401, 'AUTHENTICATION_REQUIRED');
      expect(Date.now() - started, 'the guest line is in the account cart within 30 s').toBeLessThan(30_000);
    });

    await test.step('sign-out empties the tab and keeps the account cart; signing in again merges nothing', async () => {
      await signOutOfAccount(page);
      await expectHeaderCount(page, 0);
      expect(await storedCart(page)).toBeNull();
      await openCart(page);
      await expect(ui.empty).toBeVisible();
      await expect(ui.lines).toHaveCount(0);
      expect(await account.quantities()).toEqual({ [a.id]: 2, [c.id]: 1 });

      await signInWithCart(page, customer);
      await openCart(page);
      await expect.poll(() => ui.count(a.name)).toBe(2);
      await expectHeaderCount(page, 2);
      expect(calls.merges(), 'nothing to merge').toHaveLength(1);
      expect(await account.quantities()).toEqual({ [a.id]: 2, [c.id]: 1 });
      await expect(more.signInLink, 'no prompt while signed in').toHaveCount(0);
    });

    let sentBeforeSecondCart = 0;
    await test.step('a guest cart built after sign-out is offered "Sign in to save your cart" and merges by sum', async () => {
      await signOutOfAccount(page);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
      secondMergeId = (await storedMergeId(page))!;
      expect(secondMergeId).not.toBe(firstMergeId);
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

      sentBeforeSecondCart = calls.sent('POST', accountCartPaths.merges).length;
      await signInWithCart(page, customer);
      await expectNoGuestCart(page);
      expect(calls.merges()).toHaveLength(2);
      const server = await account.get();
      expect(cartQuantities(server), 'account order, then guest order (4.4)').toEqual([[a.id, 3], [c.id, 1], [b.id, 1]]);
      expect(server.cart.pricedOn).toBe(dhakaToday());
      expect(server.cart.summary).toEqual({ items: '1366.00', saving: '9.00', availableLines: 3, unavailableLines: 0 });
      await openCart(page);
      await expectAccountCartShows(page, server);
      await expect(more.mergeNotices, 'a sum below 99 is not announced').toHaveCount(0);
    });

    await test.step('replaying the recorded merge with the Customer\'s token changes nothing', async () => {
      const server = await account.get();
      const replay = await account.merge(secondMergeId, laterLines);
      expect(replay.merge).toEqual({ mergeId: secondMergeId, replayed: true, merged: [a.id, b.id], capped: [], notMerged: [] });
      expect(cartQuantities(replay)).toEqual(cartQuantities(server));
      const other = await account.merge(secondMergeId, [{ productId: c.id, quantity: 9 }]);
      expect(other.merge, 'the same id with other lines is still a replay').toMatchObject({ replayed: true, merged: [a.id, b.id] });
      expect(cartQuantities(other)).toEqual(cartQuantities(server));
      expect(storedAccountCart(customer.username).merges).toBe(2);
    });

    await test.step('another browser that signs in sees the same cart', async () => {
      const server = await account.get();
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

    await test.step('reloads, token refreshes, returning to the tab and signing in again never merge twice', async () => {
      const unchanged = async (when: string) => {
        await expect.poll(() => ui.count(a.name), when).toBe(3);
        await expect.poll(() => ui.count(b.name), when).toBe(1);
        await expect.poll(() => ui.count(c.name), when).toBe(1);
        expect(storedAccountCart(customer.username), when)
          .toEqual({ lines: [[a.id, 3], [c.id, 1], [b.id, 1]], merges: 2 });
        expect(calls.merges(), `no further merge request ${when}`).toHaveLength(2);
        expect(await storedRaw(page, cartStorageKey), when).toBeNull();
      };
      await unchanged('after the second merge');
      for (const round of [1, 2, 3]) {
        await page.reload();
        await unchanged(`after reload ${round}`);
      }
      for (const round of [1, 2]) {
        // The next cart request meets an expired access token: it is answered 401 and repeated after one refresh. A
        // timed wait is the only way to age a token (precedent: journey.spec.ts step 4).
        await page.waitForTimeout(accessTokenLifetimeMs + 1_000);
        const read = cartResponseWhere(page, isCartRead);
        await returnToTab(page);
        expect((await read).status(), `the cart reloads after token expiry ${round}`).toBe(200);
        await unchanged(`after token refresh ${round}`);
      }
      expect(calls.calls.some((call) => call.status === 401), 'positive control: a request did meet an expired token').toBe(true);

      await signOutOfAccount(page);
      await expectHeaderCount(page, 0);
      await signInWithCart(page, customer);
      await openCart(page);
      await unchanged('after signing in again');
      const sent = calls.sent('POST', accountCartPaths.merges);
      for (const [index, call] of sent.entries()) {
        expect(call.body?.mergeId, 'every attempt, a 401 included, carried the merge id of its own cart')
          .toBe(index < sentBeforeSecondCart ? firstMergeId : secondMergeId);
      }
    });
  });

test('E2E-24-02 signed in, Add and the steppers on home, category, search and the Product page use the account cart and write nothing to web storage',
  { tag: ['@chrome-only', '@t24', '@t24-T5', '@t24-ui', '@cross-17-24', '@cross-18-24', '@cross-19-24'] },
  async ({ page, actors, api, browser }) => {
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

test('R-2 R-4 the next Customer in the same tab never sees the earlier cart; sign-out clears it and an ended session keeps the guest lines for whoever signs in next',
  { tag: ['@t23', '@t24', '@t24-T6', '@security', '@regression', '@cross-03-23', '@cross-03-24', '@cross-23-24', '@cross-23-25'] },
  async ({ page, actors, api, playwright }) => {
    test.setTimeout(180_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Handover ${token()}`);
    const kOnly = await seedCartProduct(admin, category.id, `${word()} first`, '30.00');
    const lOnly = await seedCartProduct(admin, category.id, `${word()} second`, '135.00');
    const p = await seedCartProduct(admin, category.id, `${word()} kept`, '40.00');
    const k = await registerThroughApi(api);
    const l = await registerThroughApi(api);
    await accountCartApi(api, k).seed([{ productId: kOnly.id, quantity: 4 }]);
    const lCart = await accountCartApi(api, l).seed([{ productId: lOnly.id, quantity: 2 }]);
    const cartRows = cartTableCounts();
    const ui = cartUi(page);
    const kCard = () => cardCart(storefront(page).card(kOnly.name), kOnly.name);
    const lCard = () => cardCart(storefront(page).card(lOnly.name), lOnly.name);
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
    const nothingOfK = async (when: string) => {
      const stored = await webStorageText(page);
      expect(stored.includes(kOnly.id), `no web storage key holds the first Customer's line ${when}`).toBe(false);
      expect(stored.includes(kOnly.name), when).toBe(false);
    };
    const showsNoCart = async (when: string) => {
      await expectHeaderCount(page, 0);
      await expect(kCard().stepper, `no stepper for the first Customer's Product ${when}`).toHaveCount(0);
      await expect(lCard().stepper, when).toHaveCount(0);
      await nothingOfK(when);
    };

    await test.step('the first Customer sees their own cart', async () => {
      await signInWithCart(page, k);
      await openStorefront(page, `/categories/${category.id}`);
      await expect.poll(kCard().count).toBe(4);
      await expectHeaderCount(page, 1);
      await nothingOfK('while the first Customer is signed in');
    });

    await test.step('after sign-out the tab holds an empty guest cart', async () => {
      await signOutOfAccount(page);
      await openStorefront(page, `/categories/${category.id}`);
      await showsNoCart('after sign-out');
      await expect(kCard().add).toBeEnabled();
      await openCart(page);
      await expect(ui.empty).toBeVisible();
      await expect(ui.main).not.toContainText(kOnly.name);
    });

    await test.step('while the second Customer\'s cart is loading nothing of the first is shown', async () => {
      const held = await holdAccountCart(page, isCartRead);
      try {
        await signIn(page, l.username, l.password);
        await expect(page).toHaveURL('/account');
        await held.arrived(1);
        await expectHeaderCount(page, 0);
        await page.goto(`/categories/${category.id}`);
        await held.arrived(2);
        await showsNoCart('while the second cart loads');
        await page.goto('/cart');
        await expect(ui.loading).toBeVisible();
        await expect(ui.lines).toHaveCount(0);
        await expect(ui.main).not.toContainText(kOnly.name);
        held.release();
        await expectAccountCartShows(page, lCart);
        await expect(ui.line(kOnly.name)).toHaveCount(0);
        await expectHeaderCount(page, 1);
      } finally {
        held.release();
        await held.stop();
      }
      await openStorefront(page, `/categories/${category.id}`);
      await expect.poll(lCard().count).toBe(2);
      await expect(kCard().stepper).toHaveCount(0);
      await expect(kCard().add).toBeEnabled();
      await nothingOfK('while the second Customer is signed in');
    });

    await test.step('a session that ends mid-visit leaves an empty guest cart before anyone signs in', async () => {
      await signOutOfAccount(page);
      await signInWithCart(page, k);
      await openStorefront(page, `/categories/${category.id}`);
      await expect.poll(kCard().count).toBe(4);
      await endSessionElsewhere(page);
      await accountLink(page).click();
      await expect(page).toHaveURL('/sign-in');
      await expect(page.getByRole('status').filter({ hasText: 'Your session has expired. Please sign in again.' })).toBeVisible();
      expect(await storedRaw(page, cartStorageKey), 'expiry creates no guest cart from the account cart').toBeNull();
      expect(await storedRaw(page, mergeNoticeKey)).toBeNull();
      await openStorefront(page, `/categories/${category.id}`);
      await showsNoCart('after the session ended');
      await openCart(page);
      await expect(ui.empty).toBeVisible();

      const merges = recordAccountCart(page);
      await signInWithCart(page, l);
      await openCart(page);
      await expectAccountCartShows(page, lCart);
      expect(merges.merges(), 'nothing of the first Customer was merged into the second').toEqual([]);
      expect(storedAccountCart(k.username)).toEqual({ lines: [[kOnly.id, 4]], merges: 0 });
      expect(storedAccountCart(l.username)).toEqual({ lines: [[lOnly.id, 2]], merges: 0 });
    });

    await test.step('an ended session keeps the guest line added after it and merges it only for whoever signs in next', async () => {
      await signOutOfAccount(page);
      // A failed restore: the tab is signed out on the server, then gets a guest line (D4 keeps it).
      await signInWithCart(page, k);
      await openStorefront(page, '/');
      await endSessionElsewhere(page);
      await page.goto(`/categories/${category.id}`);
      await expect(accountLink(page), 'the restore failed').toHaveCount(0);
      await addFromCard(storefront(page).card(p.name), p.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
      expect(storedAccountCart(k.username), 'the ended session saved nothing')
        .toEqual({ lines: [[kOnly.id, 4]], merges: 0 });

      await signInWithCart(page, l);
      await expectNoGuestCart(page);
      expect(storedAccountCart(l.username)).toEqual({ lines: [[lOnly.id, 2], [p.id, 1]], merges: 1 });
      expect(storedAccountCart(k.username)).toEqual({ lines: [[kOnly.id, 4]], merges: 0 });
    });

    await test.step('a separately opened tab shows the account cart; sign-out clears the cart and the search', async () => {
      // The account cart belongs to the session, not the tab.
      const other = await page.context().newPage();
      try {
        await openStorefront(other, '/');
        await expectHeaderCount(other, 2);
        expect(await storedCart(other), 'and stores nothing').toBeNull();
      } finally {
        await other.close();
      }
      await searchSomething();
      await signOutOfAccount(page);
      await expectHeaderCount(page, 0);
      expect(await storedCart(page), 'sign-out leaves no guest cart').toBeNull();
      expect(await storedSearch(page), 'sign-out clears the search').toBeNull();
      expect(storedAccountCart(l.username).lines, 'sign-out keeps the account cart').toEqual([[lOnly.id, 2], [p.id, 1]]);
    });

    await test.step('a session revoked elsewhere fails its restore with 401; unmerged guest lines stay, the search goes', async () => {
      // A failed merge is the one state in which a signed-in tab still holds guest lines (Ticket 24 E5).
      await addOnCategory();
      const outage = await failMerge(page);
      await signIn(page, l.username, l.password);
      await expect(page).toHaveURL('/account');
      await expect.poll(outage.failed).toBeGreaterThanOrEqual(1);
      await searchSomething();
      expect(await storedQuantities(page), 'a failed merge keeps the guest lines').toEqual({ [p.id]: 1 });
      // The account link renders only after the session restore finished, so MW_REFRESH is no longer being rotated.
      await expect(accountLink(page)).toBeVisible();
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
      expect(storedAccountCart(l.username), 'nothing was merged for the ended session')
        .toEqual({ lines: [[lOnly.id, 2], [p.id, 1]], merges: 1 });

      await signInWithCart(page, l);
      await expectNoGuestCart(page);
      expect(storedAccountCart(l.username), 'the kept guest line merged at the next sign-in')
        .toEqual({ lines: [[lOnly.id, 2], [p.id, 2]], merges: 2 });
    });

    await test.step('the only cart state on the server is the two account carts', async () => {
      const names = (await page.context().cookies()).map((cookie) => cookie.name);
      expect(names.filter((name) => /cart/i.test(name)), 'no cart cookie').toEqual([]);
      expect(storedAccountCart(k.username)).toEqual({ lines: [[kOnly.id, 4]], merges: 0 });
      expect(cartTableCounts(), 'no other row was written').toEqual({ lines: cartRows.lines + 1, merges: cartRows.merges + 2 });
    });
  });

test('R-3 a duplicated tab replays the merge and two tabs with different guest carts both merge',
  { tag: ['@t24', '@t24-T6', '@regression', '@cross-23-24'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Tabs ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} copied`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} other`, '135.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 1 }]);

    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(a.name), a.name);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1 });
    const mergeId = (await storedMergeId(page))!;
    const copy = (await storedRaw(page, cartStorageKey))!;

    // "Duplicate tab" copies sessionStorage into the new tab; a third tab is filled separately.
    const duplicate = await page.context().newPage();
    const separate = await page.context().newPage();
    try {
      await openStorefront(duplicate, '/');
      await writeStoredCart(duplicate, copy);
      await duplicate.reload();
      await expectHeaderCount(duplicate, 1);
      await openStorefront(separate, `/categories/${category.id}`);
      await addFromCard(storefront(separate).card(a.name), a.name);
      await addFromCard(storefront(separate).card(b.name), b.name);
      await cardCart(storefront(separate).card(b.name), b.name).increase.click();
      await expect.poll(() => storedQuantities(separate)).toEqual({ [a.id]: 1, [b.id]: 2 });
      const otherMergeId = (await storedMergeId(separate))!;
      expect(otherMergeId, 'a separately filled tab is another selection (E2)').not.toBe(mergeId);
      expect(otherMergeId).toMatch(lowerUuid);

      const first = await (await signInWithCart(page, customer)).json() as AccountCart;
      expect(first.merge).toMatchObject({ mergeId, replayed: false, merged: [a.id] });
      await expectNoGuestCart(page);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2]], merges: 1 });

      await test.step('the duplicate restores the session and replays: quantities once', async () => {
        const replay = cartResponseWhere(duplicate, isCartMerge);
        await duplicate.reload();
        const body = await (await replay).json() as AccountCart;
        expect(body.merge).toMatchObject({ mergeId, replayed: true, merged: [a.id] });
        await expectNoGuestCart(duplicate);
        await openCart(duplicate);
        await expect.poll(() => cartUi(duplicate).count(a.name)).toBe(2);
        await expect(accountCartUi(duplicate).mergeNotices).toHaveCount(0);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2]], merges: 1 });
      });

      await test.step('the separately filled tab is a second merge and is summed', async () => {
        const second = cartResponseWhere(separate, isCartMerge);
        await separate.reload();
        const body = await (await second).json() as AccountCart;
        expect(body.merge).toMatchObject({ mergeId: otherMergeId, replayed: false, merged: [a.id, b.id] });
        await expectNoGuestCart(separate);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3], [b.id, 2]], merges: 2 });
      });

      await test.step('the first tab shows the other tabs\' result when the Customer returns to it', async () => {
        await openCart(page);
        const read = cartResponseWhere(page, isCartRead);
        await returnToTab(page);
        await read;
        await expect.poll(() => cartUi(page).count(a.name)).toBe(3);
        await expect.poll(() => cartUi(page).count(b.name)).toBe(2);
      });
    } finally {
      await duplicate.close();
      await separate.close();
    }
  });

/**
 * A guest cart of five lines is merged into a Customer's 48-line cart: one line is capped, one Product was retired, one
 * no longer fits and one was repriced. Ends signed in at 320 px, before /cart is opened.
 */
async function mergeWithConflicts(
  page: Page, actors: (kind: ActorKind) => Promise<ApiActor>, api: APIRequestContext,
) {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Conflict ${token()}`);
  const longUnit = 'Box of 50 strips of 10 film-coated tablets';
  const c = await seedCartProduct(admin, category.id, `${word()} Paracetamol Extended Release 665 mg`, '10.00', null,
    { saleUnit: longUnit });
  const gone = await seedCartProduct(admin, category.id, `${word()} retired`, '20.00');
  const twin = await seedCartProduct(admin, category.id, `${word()} twin`, '20.00', null, { genericName: gone.genericName });
  const fits = await seedCartProduct(admin, category.id, `${word()} fits`, '30.00');
  const extra = await seedCartProduct(admin, category.id, `${word()} extra`, '40.00');
  const repriced = await seedCartProduct(admin, category.id, `${word()} repriced`, '50.00');
  const filler = await createCategory(admin, `Filler ${token()}`);
  expect(seedSearchCatalog(filler.id, word(), 47)).toBe(47);
  const catalog = publicCatalog(api);
  const fillers = [...(await catalog.categoryPage(filler.id, 0)).items, ...(await catalog.categoryPage(filler.id, 1)).items];
  expect(fillers).toHaveLength(47);
  const customer = await registerThroughApi(api);
  const account = accountCartApi(api, customer);
  await account.seed([{ productId: c.id, quantity: 98 }, ...fillers.map((card) => ({ productId: card.id, quantity: 1 }))]);
  expect((await account.get()).cart.lines, '48 account lines before the merge').toHaveLength(48);

  await openStorefront(page, `/products/${c.id}`);
  await addFromProductPage(page, c.name, 5);
  await openStorefront(page, `/categories/${category.id}`);
  for (const product of [gone, repriced, fits, extra]) await addFromCard(storefront(page).card(product.name), product.name);
  await expect.poll(() => storedQuantities(page))
    .toEqual({ [c.id]: 5, [gone.id]: 1, [repriced.id]: 1, [fits.id]: 1, [extra.id]: 1 });
  const mergeId = (await storedMergeId(page))!;
  await repriceProduct(admin, repriced.id, '60.00');
  await deactivateProduct(admin, gone.id);

  await page.setViewportSize({ width: 320, height: 800 });
  const merged = await (await signInWithCart(page, customer)).json() as AccountCart;
  expect(merged.merge).toEqual({
    mergeId, replayed: false, merged: [c.id, repriced.id, fits.id], capped: [c.id],
    notMerged: [{ productId: gone.id, reason: 'UNAVAILABLE' }, { productId: extra.id, reason: 'CART_FULL' }],
  });
  await expectNoGuestCart(page);
  const server = await account.get();
  const quantities = Object.fromEntries(cartQuantities(server));
  expect(server.cart.lines).toHaveLength(50);
  expect([quantities[c.id], quantities[repriced.id], quantities[fits.id]]).toEqual([99, 1, 1]);
  for (const absent of [gone, extra, twin]) expect(quantities[absent.id], 'not saved anywhere').toBeUndefined();
  return { account, server, longUnit, c, gone, twin, extra, repriced };
}

test('E2E-24-04 a capped line, an unavailable Product, a full cart and a changed price are each named on /cart after a merge',
  { tag: ['@t24', '@t24-T5', '@t24-ui', '@cross-14-24', '@cross-23-24', '@cross-24-25'] },
  async ({ page, actors, api }) => {
    test.setTimeout(300_000);
    const { account, server, longUnit, c, gone, twin, extra, repriced } = await mergeWithConflicts(page, actors, api);

    await test.step('the notice survives a reload before /cart is first opened (E12)', async () => {
      await openStorefront(page, '/');
      await loadWithAccountCart(page, () => page.reload());
      await expectHeaderCount(page, 50);
      expect(await storedRaw(page, mergeNoticeKey), 'the outcome is kept for /cart').not.toBeNull();
    });

    const ui = cartUi(page);
    const more = accountCartUi(page);
    await test.step('/cart names each conflict and the price change with the names the guest tab had', async () => {
      await openCart(page);
      await expect(more.mergeCapped(longUnit, c.name)).toBeVisible();
      await expect(more.mergeUnavailable(gone.name)).toBeVisible();
      await expect(more.mergeFull(extra.name)).toBeVisible();
      await expect(more.mergeNotices).toHaveCount(3);
      await expect(ui.notice(repriced.name, '60.00', '50.00')).toBeVisible();
      await expect(ui.line(repriced.name)).toContainText(taka('60.00'));
      await expectAccountCartShows(page, server);
      await expect.poll(() => ui.count(c.name)).toBe(99);
      await expect(ui.increase(c.name)).toBeDisabled();
      for (const absent of [gone, extra, twin]) await expect(ui.line(absent.name), 'no line and no substitute').toHaveCount(0);
      await expect(more.mergeFailed).toHaveCount(0);
      await expect(more.notices, 'no notice speaks of stock, reservation or holding').not.toContainText(reservationWords);
      for (const notice of await more.mergeNotices.all()) {
        await expect(notice, 'a merge notice uses the warn alert markup').toHaveClass(/alert-warn/);
      }
      await expect.poll(async () => (await account.get()).seenPrices.find((item) => item.productId === repriced.id)?.price)
        .toBe('60.00');
    });
  });

test('E2E-24-05 the merge notices share one live region, fit at 320 and 1280 px and are gone after the Customer leaves /cart',
  { tag: ['@t24', '@t24-T5', '@t24-T7', '@t24-ui', '@a11y', '@cross-23-24'] },
  async ({ page, actors, api }) => {
    test.setTimeout(300_000);
    const { account, server, longUnit, c, gone, extra, repriced } = await mergeWithConflicts(page, actors, api);
    const ui = cartUi(page);
    const more = accountCartUi(page);
    await openCart(page);
    await expect(more.mergeNotices).toHaveCount(3);
    await expect(ui.notice(repriced.name, '60.00', '50.00')).toBeVisible();

    await test.step('one polite live region holds every notice; no status role is added', async () => {
      await expect(more.notices).toHaveCount(1);
      await expect(more.notices).toHaveAttribute('aria-live', 'polite');
      await expect(more.notices.locator('[role="status"], [aria-live]'), 'no nested live region or status role').toHaveCount(0);
      await expect(more.notices).not.toHaveAttribute('role', 'status');
      for (const notice of await ui.main.locator('.alert').all()) {
        expect(await notice.evaluate((element) => element.closest('.cart-notices') !== null), 'a notice is inside the region')
          .toBe(true);
      }
      await expect(ui.alert, 'information is not announced as an alert').toHaveCount(0);
    });

    await test.step('every notice and control fits at 320 px and 1280 px', async () => {
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await horizontalOverflow(page), `no horizontal scroll at ${width} px`).toBeLessThanOrEqual(0);
        for (const notice of [more.mergeCapped(longUnit, c.name), more.mergeUnavailable(gone.name),
          more.mergeFull(extra.name), ui.notice(repriced.name, '60.00', '50.00')]) {
          await expect(notice).toBeVisible();
          const box = (await notice.boundingBox())!;
          expect(box.x, `a notice starts inside the page at ${width} px`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `a notice ends inside the page at ${width} px`).toBeLessThanOrEqual(width + 1);
        }
        await expectTallTargets([ui.main]);
        await expectTargets([ui.remove(c.name), ui.decrease(c.name), ui.increase(repriced.name), cartCheckout(page).checkout]);
      }
    });

    await test.step('the notices are gone after the Customer leaves /cart, and the price change was shown once', async () => {
      await ui.lineLink(c.name).click();
      await expect(page).toHaveURL(`/products/${c.id}`);
      await ui.headerLink.click();
      await expect(page).toHaveURL('/cart');
      await expect.poll(() => ui.count(c.name)).toBe(99);
      await expect(more.mergeNotices).toHaveCount(0);
      expect(await storedRaw(page, mergeNoticeKey)).toBeNull();
      expect(cartQuantities(await account.get()), 'reading the notice changed nothing').toEqual(cartQuantities(server));
      await page.reload();
      await expect.poll(() => ui.count(repriced.name)).toBe(1);
      await expect(ui.notices, 'the notice was shown once').toHaveCount(0);
    });
  });

test('E2E-24-05 a staff price change is announced once across reloads and a deactivated Product can only be removed',
  { tag: ['@chrome-only', '@t24', '@t24-T5', '@t24-ui', '@cross-14-24', '@cross-16-24'] },
  async ({ page, actors, api }) => {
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

test('E4 a Product added while the session is still restoring is merged as soon as the session exists',
  { tag: ['@chrome-only', '@t24', '@t24-T6', '@regression', '@cross-03-24', '@cross-23-24'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Restore ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} early`, '30.00');
    const customer = await registerThroughApi(api);
    const calls = recordAccountCart(page);
    await signInWithCart(page, customer);

    // Hold the answer of the restore's refresh, so the page is still without a session when Add is pressed.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let refreshing!: () => void;
    const arrived = new Promise<void>((resolve) => { refreshing = resolve; });
    await page.route(`${apiUrl}/api/auth/refresh`, async (route) => {
      const response = await route.fetch();
      refreshing();
      await gate;
      await route.fulfill({ response });
    });
    try {
      await page.goto(`/categories/${category.id}`);
      await arrived;
      await addFromCard(storefront(page).card(p.name), p.name);
      await expect.poll(() => storedQuantities(page), 'without a session the line is a guest line').toEqual({ [p.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      expect(calls.merges(), 'nothing is merged before the session exists').toEqual([]);
      const merged = cartResponseWhere(page, isCartMerge);
      release();
      const body = await (await merged).json() as AccountCart;
      expect(body.merge).toMatchObject({ mergeId, replayed: false, merged: [p.id] });
      await expectNoGuestCart(page);
      await expect.poll(cardCart(storefront(page).card(p.name), p.name).count, 'the card keeps its stepper').toBe(1);
      await expectHeaderCount(page, 1);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[p.id, 1]], merges: 1 });
    } finally {
      release();
      await page.unroute(`${apiUrl}/api/auth/refresh`);
    }
  });
