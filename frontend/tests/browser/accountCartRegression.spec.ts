import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, accountCartUi, addFromCard, cardCart, cartCopy, cartQuantities, cartResponseWhere, cartStorageKey,
  cartUi, expectAccountCartShows, expectHeaderCount, expectNoGuestCart, holdAccountCart, horizontalOverflow, isCartMerge, isCartRead,
  isLineCommand, loadWithAccountCart, mergeNoticeKey, openCart, recordAccountCart, returnToTab, seedCartProduct, signInWithCart,
  signOutOfAccount, storedAccountCart, storedMergeId, storedQuantities, storedRaw, test, watchPageErrors, webStorageText,
  writeStoredCart, type AccountCart,
} from './cartSupport';
import {
  checkoutUi, expectPlacementResponse, fillRecipient, openCheckoutByLink, placementResponseWhere, ready, syntheticRecipient,
} from './checkoutSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { word } from './searchSupport';
import { lowerUuid, openStorefront, storefront, taka } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';
import { accessTokenLifetimeMs, apiUrl } from './testApi';

/**
 * Ticket 24 T6 browser regressions: R-1 (no doubling), R-2 (no previous Customer's cart), R-3 (duplicated and separate
 * guest tabs), the browser half of S-2 (tampered storage) and Rec-4 (overlapping answers). Their backend halves, S-1,
 * S-3, S-4, C-1…C-3 and Rec-1…Rec-3 live in the `bd.mediwish.cart` ITs. The guest regression R-4 is the updated
 * `cartRegression.spec.ts`.
 *
 * Written test-first: each test fails where it first seeds through the account-cart API or waits for the merge.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t24', '@t24-T6', '@regression', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

const accountLink = (page: Page) => page.getByRole('banner').locator('a[href="/account"]');

/** Ends the page's session on the server, as a sign-out elsewhere would; the page still believes it is signed in. */
async function endSessionElsewhere(page: Page): Promise<void> {
  // The account link renders only after the session restore finished, so MW_REFRESH is no longer being rotated.
  await expect(accountLink(page)).toBeVisible();
  const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
  expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status()).toBe(204);
}

test('R-1 reloads, token refreshes, returning to the tab and signing in again never merge twice',
  t6('@cross-03-24', '@cross-23-24', '@cross-24-25'), async ({ page, actors, api }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Once ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} shared`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} guest`, '135.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 2 }]);
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(a.name), a.name);
    await addFromCard(storefront(page).card(b.name), b.name);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
    const calls = recordAccountCart(page);
    const ui = cartUi(page);
    const merged = [[a.id, 3], [b.id, 1]];
    const unchanged = async (when: string) => {
      await expect.poll(() => ui.count(a.name), when).toBe(3);
      await expect.poll(() => ui.count(b.name), when).toBe(1);
      expect(storedAccountCart(customer.username), when).toEqual({ lines: merged, merges: 1 });
      expect(calls.merges(), `one merge request ${when}`).toHaveLength(1);
      expect(await storedRaw(page, cartStorageKey), when).toBeNull();
    };

    await signInWithCart(page, customer);
    await expectNoGuestCart(page);
    await openCart(page);
    await unchanged('after the merge');

    for (const round of [1, 2, 3]) {
      await page.reload();
      await unchanged(`after reload ${round}`);
    }
    for (const round of [1, 2]) {
      // The next cart request meets an expired access token: it is answered 401 and repeated after one refresh. A timed
      // wait is the only way to age a token (precedent: journey.spec.ts step 4).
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
    for (const call of calls.sent('POST', accountCartPaths.merges)) {
      expect(call.body?.mergeId, 'every attempt, a 401 included, carried one merge id').toBe(calls.merges()[0].body?.mergeId);
    }

    await test.step('Ticket 25: placing an Order with a typed address empties the cart and never merges again', async () => {
      const checkout = checkoutUi(page);
      await openCheckoutByLink(page);
      await ready(checkout, { account: true, items: '225.00' });
      await expect(checkout.radios, 'no saved address: the four fields').toHaveCount(0);
      await fillRecipient(checkout, syntheticRecipient());
      const answered = placementResponseWhere(page);
      await checkout.placeOrder.click();
      await expectPlacementResponse(await answered, { status: 201, guest: false });
      await expect(checkout.placedHeading).toBeVisible();
      expect(storedAccountCart(customer.username), 'the Order emptied the account cart').toEqual({ lines: [], merges: 1 });
      await loadWithAccountCart(page, () => page.reload());
      await expect(checkout.main.getByRole('heading', { name: cartCopy.empty, exact: true }), 'the restored cart is empty')
        .toBeVisible();
      await expectHeaderCount(page, 0);
      expect(calls.merges(), 'still one merge request after the Order').toHaveLength(1);
      expect(await storedRaw(page, cartStorageKey), 'no guest cart reappears').toBeNull();
    });
  });

test('R-2 the next Customer in the same tab never sees the previous Customer\'s cart, even while theirs loads',
  t6('@security', '@cross-03-24'), async ({ page, actors, api }) => {
    test.setTimeout(180_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Handover ${token()}`);
    const kOnly = await seedCartProduct(admin, category.id, `${word()} first`, '30.00');
    const lOnly = await seedCartProduct(admin, category.id, `${word()} second`, '135.00');
    const k = await registerThroughApi(api);
    const l = await registerThroughApi(api);
    await accountCartApi(api, k).seed([{ productId: kOnly.id, quantity: 4 }]);
    const lCart = await accountCartApi(api, l).seed([{ productId: lOnly.id, quantity: 2 }]);
    const ui = cartUi(page);
    const kCard = () => cardCart(storefront(page).card(kOnly.name), kOnly.name);
    const lCard = () => cardCart(storefront(page).card(lOnly.name), lOnly.name);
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
    });

    expect(storedAccountCart(k.username)).toEqual({ lines: [[kOnly.id, 4]], merges: 0 });
    expect(storedAccountCart(l.username)).toEqual({ lines: [[lOnly.id, 2]], merges: 0 });
  });

test('R-2 an expired session keeps the guest lines added before it and merges them only for whoever signs in next',
  t6('@security', '@cross-03-24', '@cross-23-24'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Kept ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} kept`, '30.00');
    const k = await registerThroughApi(api);
    const l = await registerThroughApi(api);

    // A failed restore: the tab is signed out on the server, then gets a guest line (D4 keeps it).
    await signInWithCart(page, k);
    await openStorefront(page, '/');
    await endSessionElsewhere(page);
    await page.goto(`/categories/${category.id}`);
    await expect(accountLink(page), 'the restore failed').toHaveCount(0);
    await addFromCard(storefront(page).card(p.name), p.name);
    await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
    expect(storedAccountCart(k.username), 'the ended session saved nothing').toEqual({ lines: [], merges: 0 });

    await signInWithCart(page, l);
    await expectNoGuestCart(page);
    expect(storedAccountCart(l.username)).toEqual({ lines: [[p.id, 1]], merges: 1 });
    expect(storedAccountCart(k.username)).toEqual({ lines: [], merges: 0 });
  });

test('R-3 a duplicated tab replays the merge; two tabs with different guest carts both merge',
  t6('@cross-23-24'), async ({ page, actors, api }) => {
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

test('R-3 changing the guest selection gives it a new merge id; refreshing its prices does not',
  t6('@cross-23-24'), async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Identity ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} one`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} two`, '135.00');
    const ui = cartUi(page);
    const ids: string[] = [];
    const next = async (changed: boolean, when: string) => {
      const before = ids.at(-1);
      if (changed) await expect.poll(() => storedMergeId(page), when).not.toBe(before ?? null);
      const id = (await storedMergeId(page))!;
      expect(id, when).toMatch(lowerUuid);
      if (!changed) expect(id, when).toBe(before);
      ids.push(id);
    };

    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(a.name), a.name);
    await next(true, 'the first add');
    await addFromCard(storefront(page).card(b.name), b.name);
    await next(true, 'a second Product');
    await openCart(page);
    await expect(ui.lines).toHaveCount(2);
    await next(false, 'a quote that only refreshes prices and names');
    await page.reload();
    await expect(ui.lines).toHaveCount(2);
    await next(false, 'a reload');
    await ui.increase(a.name).click();
    await expect.poll(() => ui.count(a.name)).toBe(2);
    await next(true, 'a quantity change');
    await ui.remove(b.name).click();
    await expect(ui.lines).toHaveCount(1);
    await next(true, 'a removal');
    expect(new Set(ids).size, 'four selections, four ids; none is reused').toBe(4);
  });

test('S-2 a tampered guest cart merges only its valid lines at server prices; a tampered merge notice is ignored',
  t6('@security', '@cross-23-24'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Tamper ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} honest`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} greedy`, '40.00');
    const unknown = randomUUID();
    const unknownName = `${word()} vanished`;
    const customer = await registerThroughApi(api);
    const victim = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    const calls = recordAccountCart(page);
    const errors = watchPageErrors(page);
    const ui = cartUi(page);
    const more = accountCartUi(page);
    const marker = `${word()}forged`;

    await openStorefront(page, '/');
    await writeStoredCart(page, {
      v: 2, mergeId: 'not-a-uuid', userId: victim.username,
      lines: [
        { productId: a.id, quantity: 2, seenPrice: '30.00', name: a.name, saleUnit: 'Strip of 10 tablets', price: '0.01' },
        { productId: b.id, quantity: 500, seenPrice: '40.00', name: b.name, saleUnit: 'Strip of 10 tablets' },
        { productId: `not-a-uuid-${word()}`, quantity: 1, seenPrice: '1.00', name: 'Bad id', saleUnit: 'Strip of 10 tablets' },
        { productId: unknown, quantity: 2, seenPrice: '5.00', name: unknownName, saleUnit: 'Bottle of 100 ml' },
      ],
    });
    await page.reload();
    await expectHeaderCount(page, 2);

    const merged = await (await signInWithCart(page, customer)).json() as AccountCart;
    await test.step('the merge carries a fresh UUID and only productId and quantity of the valid lines', async () => {
      expect(calls.merges()).toHaveLength(1);
      const body = calls.merges()[0].body as { mergeId: string; lines: unknown[] };
      expect(Object.keys(body).sort()).toEqual(['lines', 'mergeId']);
      expect(body.mergeId, 'a malformed stored id is replaced (E3)').toMatch(lowerUuid);
      expect(body.lines).toEqual([{ productId: a.id, quantity: 2 }, { productId: unknown, quantity: 2 }]);
      expect(merged.merge).toMatchObject({ merged: [a.id], notMerged: [{ productId: unknown, reason: 'UNAVAILABLE' }] });
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2]], merges: 1 });
      expect(storedAccountCart(victim.username), 'a userId in storage reaches no other account').toEqual({ lines: [], merges: 0 });
    });

    await test.step('/cart shows the server price and names the unknown Product as not added', async () => {
      await openCart(page);
      await expectAccountCartShows(page, await account.get());
      await expect(ui.line(a.name)).toContainText(taka('30.00'));
      await expect(ui.main).not.toContainText(taka('0.01'));
      await expect(more.mergeUnavailable(unknownName)).toBeVisible();
      await expect(more.mergeNotices).toHaveCount(1);
      await expect(ui.line(b.name), 'a quantity of 500 was dropped, not merged').toHaveCount(0);
      await expect(ui.lines).toHaveCount(1);
    });

    await test.step('a forged merge notice is never executed; a malformed one is not shown at all', async () => {
      const forge = async (value: unknown) => {
        await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw),
          [mergeNoticeKey, typeof value === 'string' ? value : JSON.stringify(value)] as const);
        await page.reload();
        await expect.poll(() => ui.count(a.name), 'the cart is still shown').toBe(2);
        await expect(page.locator(`#${marker}, img[onerror], main script`), 'stored text creates no element').toHaveCount(0);
        expect(await page.title(), 'and runs no script').not.toContain(marker);
      };
      // Malformed values (E12: validated on read like the cart) are ignored entirely.
      for (const malformed of ['{broken', `"${marker}"`, { v: 9, items: [{ kind: 'UNAVAILABLE', name: marker }] },
        { v: 1, items: marker }, { v: 1, items: [{ kind: `${marker}-kind`, name: marker }] },
        { v: 1, items: [{ kind: 'UNAVAILABLE', name: { text: marker } }] }, { v: 1 }, [marker]]) {
        await forge(malformed);
        await expect(ui.main, 'a malformed notice is not rendered').not.toContainText(marker);
      }
      // Values that may pass validation are public text only: markup is shown as text or dropped, never interpreted.
      const markup = `<b id="${marker}">${marker}</b><img src=x onerror="document.title='${marker}'">`;
      for (const kind of ['UNAVAILABLE', 'CART_FULL', 'CAPPED', 'PRICE_CHANGED', 'unavailable', 'full', 'capped', 'price']) {
        await forge({ v: 1, items: [{ kind, name: markup, saleUnit: markup, price: markup, previous: markup, html: markup }] });
      }
      await forge({ v: 1, items: Array.from({ length: 500 }, () => ({ kind: 'UNAVAILABLE', name: markup })) });
      expect(await horizontalOverflow(page), 'a flood of forged items cannot break the layout').toBeLessThanOrEqual(0);
      expect(errors, 'no forged value raised a page error').toEqual([]);
      expect(cartQuantities(await account.get()), 'reading a forged notice changes nothing').toEqual([[a.id, 2]]);
      for (const call of calls.calls) expect(JSON.stringify(call.body ?? {}), 'no forged text is ever sent').not.toContain(marker);
    });
  });

test('E4 a Product added while the session is still restoring is merged as soon as the session exists',
  t6('@cross-03-24', '@cross-23-24'), async ({ page, actors, api }) => {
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

test('E13 rapid stepper presses send absolute quantities one at a time and end on the pressed quantity',
  t6('@cross-23-24'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Rapid ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} rapid`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} still`, '40.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }]);
    const ui = cartUi(page);
    await signInWithCart(page, customer);
    await openCart(page);
    await expect.poll(() => ui.count(a.name)).toBe(1);
    const calls = recordAccountCart(page);

    await test.step('five presses: the count follows at once, the server ends at 6, no request is an increment', async () => {
      for (let press = 0; press < 5; press += 1) await ui.increase(a.name).click();
      await expect.poll(() => ui.count(a.name), 'the optimistic count').toBe(6);
      await expect.poll(account.quantities).toEqual({ [a.id]: 6, [b.id]: 1 });
      await expect(ui.busy).toHaveCount(0);
      const puts = calls.applied('PUT', accountCartPaths.line(a.id));
      expect(puts.length, 'superseded commands are dropped, never multiplied').toBeLessThanOrEqual(5);
      expect(puts.length).toBeGreaterThanOrEqual(1);
      for (const put of puts) expect(Object.keys(put.body ?? {}), 'an absolute quantity only').toEqual(['quantity']);
      const sent = puts.map((put) => put.body!.quantity as number);
      expect(sent, 'quantities only ever rise towards the pressed value').toEqual([...sent].sort((x, y) => x - y));
      expect(sent.at(-1), 'the last command carries the final quantity').toBe(6);
      await expectAccountCartShows(page, await account.get());
    });

    await test.step('while a command is in flight the summary is busy and shows no stale total; one command is sent at a time', async () => {
      const held = await holdAccountCart(page, isLineCommand);
      try {
        await ui.increase(a.name).click();
        await held.arrived(1);
        await ui.increase(a.name).click();
        await ui.increase(b.name).click();
        await expect.poll(() => ui.count(a.name)).toBe(8);
        await expect(ui.busy.first(), 'pending is exposed with aria-busy').toBeVisible();
        await expect(ui.summary, 'no old total beside a new quantity').not.toContainText(taka('220.00'));
        expect(held.requests, 'the next command waits for the answer of the first').toHaveLength(1);
        held.release();
        await held.settled();
        await expect.poll(account.quantities).toEqual({ [a.id]: 8, [b.id]: 2 });
        await expect(ui.busy).toHaveCount(0);
        await expectAccountCartShows(page, await account.get());
      } finally {
        held.release();
        await held.stop();
      }
    });

    await test.step('− at 1 and Remove both delete the line on the server', async () => {
      await ui.decrease(b.name).click();
      await expect.poll(() => ui.count(b.name)).toBe(1);
      await ui.decrease(b.name).click();
      await expect(ui.line(b.name)).toHaveCount(0);
      await expect.poll(account.quantities).toEqual({ [a.id]: 8 });
      // The server read can see the commit before the page's `response` event for the DELETE is recorded.
      await expect.poll(() => calls.applied('DELETE', accountCartPaths.line(b.id)).length, 'a removal is a DELETE, not quantity 0')
        .toBeGreaterThanOrEqual(1);
      for (const put of calls.applied('PUT')) expect(put.body?.quantity, 'quantity 0 is never sent').not.toBe(0);
      await expectHeaderCount(page, 1);
    });
  });

test('Rec-4 a late cart answer never replaces newer state, and an answer after sign-out is ignored',
  t6('@cross-03-24'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Late ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} late`, '30.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 2 }]);
    const ui = cartUi(page);
    await signInWithCart(page, customer);
    await openCart(page);
    await expect.poll(() => ui.count(a.name)).toBe(2);

    await test.step('two reads answered out of order: the page shows the newer one', async () => {
      const held = await holdAccountCart(page, isCartRead);
      try {
        await returnToTab(page);
        await held.arrived(1);
        await account.put(a.id, 7);
        await returnToTab(page);
        await held.arrived(2);
        held.requests[1].release();
        await held.requests[1].settled;
        await expect.poll(() => ui.count(a.name), 'the newer read is shown').toBe(7);
        held.requests[0].release();
        await held.requests[0].settled;
        await expect(ui.busy).toHaveCount(0);
        expect(await ui.count(a.name), 'the older answer is discarded').toBe(7);
        await expectHeaderCount(page, 1);
      } finally {
        held.release();
        await held.stop();
      }
    });

    await test.step('a read answered after a newer command does not undo the command', async () => {
      const held = await holdAccountCart(page, isCartRead);
      try {
        await returnToTab(page);
        await held.arrived(1);
        const command = cartResponseWhere(page, isLineCommand);
        await ui.increase(a.name).click();
        expect((await command).status()).toBe(200);
        await expect.poll(() => ui.count(a.name)).toBe(8);
        held.release();
        await held.settled();
        await expect(ui.busy).toHaveCount(0);
        expect(await ui.count(a.name), 'the stale 7 is not shown').toBe(8);
        expect(await account.quantities()).toEqual({ [a.id]: 8 });
      } finally {
        held.release();
        await held.stop();
      }
    });

    await test.step('a command answered after sign-out shows nothing and stores nothing', async () => {
      const held = await holdAccountCart(page, isLineCommand);
      try {
        await ui.increase(a.name).click();
        await held.arrived(1);
        await expect.poll(account.quantities, 'the server applied it').toEqual({ [a.id]: 9 });
        await accountLink(page).click();
        await expect(page).toHaveURL('/account');
        await page.getByRole('button', { name: 'Sign out', exact: true }).click();
        await expect(page).toHaveURL('/');
        held.release();
        await held.settled();
        await expectHeaderCount(page, 0);
        expect(await storedRaw(page, cartStorageKey), 'the late answer is not kept as a guest cart').toBeNull();
        const stored = await webStorageText(page);
        expect(stored.includes(a.id)).toBe(false);
        await page.getByRole('banner').locator('a[href="/cart"]').click();
        await expect(page).toHaveURL('/cart');
        await expect(ui.empty).toBeVisible();
        await expect(ui.lines).toHaveCount(0);
      } finally {
        held.release();
        await held.stop();
      }
    });
  });
