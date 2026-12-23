import { createCategory, expect, tabTo, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, accountCartUi, addFromCard, addFromProductPage, blockSessionStorage, cardCart, cartCopy,
  cartResponseWhere, cartStorageKey, cartUi, expectAccountCartShows, expectHeaderCount, expectNoGuestCart, expectTargets,
  failAccountCart, failMerge, horizontalOverflow, isCartMerge, isCartRead, isLineCommand, loadWithAccountCart,
  loseAccountCartAnswer, openCart, productCart, recordAccountCart, seedCartProduct, signInWithCart, signOutOfAccount,
  storedAccountCart, storedMergeId, storedQuantities, storedRaw, test, watchPageErrors, type AccountCart,
} from './cartSupport';
import { cartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { setAccountState } from './profileSupport';
import { copyText, expectTallTargets, hasFocusRing, word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';

/**
 * The account cart when something goes wrong (Ticket 24 E2E-24-07, E2E-24-08 and blocked `sessionStorage`). The failures
 * are network errors injected for this page's cart requests only (`failAccountCart`, `failMerge`,
 * `loseAccountCartAnswer`); the jar and PostgreSQL stay up for the server-side assertions. No Product id, name, merge id
 * or request body is written to a title or log.
 */
test.beforeEach(() => assertAwayFromDhakaMidnight());

test('E2E-24-07 a failed read and a failed merge are alerts whose Try again works by keyboard; a failed update by keyboard keeps focus on its control; a merge whose answer was lost is replayed, not doubled',
  { tag: ['@chrome-only', '@t24', '@t24-T5', '@t24-T7', '@t24-ui', '@a11y', '@outage', '@regression', '@cross-23-24'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Outage ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} waiting`, '135.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    const server = await account.seed([{ productId: a.id, quantity: 1 }]);
    const ui = cartUi(page);
    const more = accountCartUi(page);

    await test.step('a failed cart read shows one alert with Try again, never an empty cart', async () => {
      await signInWithCart(page, customer);
      const outage = await failAccountCart(page, isCartRead);
      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto('/cart');
      await expect(more.loadFailed).toBeVisible();
      await expect(ui.alert, 'one alert, not two').toHaveCount(1);
      await expect(ui.alert).toHaveText(copyText(cartCopy.loadFailed));
      await expect(ui.tryAgain).toBeVisible();
      await expect(ui.empty, 'a failed read is not an empty cart').toHaveCount(0);
      await expect(ui.lines).toHaveCount(0);
      await expect(ui.main, 'no stale line').not.toContainText(a.name);
      await expectHeaderCount(page, 0);
      expect(outage.failed()).toBeGreaterThanOrEqual(1);
      expect(await horizontalOverflow(page), 'the alert fits at 320 px').toBeLessThanOrEqual(0);
      await expectTallTargets([ui.main]);

      // While the read fails, a card shows no saved quantity and the tab stores no line.
      await openStorefront(page, `/categories/${category.id}`);
      const controls = cardCart(storefront(page).card(a.name), a.name);
      await expect(controls.add, 'the card is rendered').toBeVisible();
      await expect(controls.stepper, 'an unknown cart shows no stepper').toHaveCount(0);
      expect(await storedQuantities(page)).toEqual({});

      await page.goto('/cart');
      await expect(more.loadFailed).toBeVisible();
      await outage.stop();
      await tabTo(page, ui.tryAgain);
      expect(await hasFocusRing(ui.tryAgain)).toBe(true);
      const read = cartResponseWhere(page, isCartRead);
      await page.keyboard.press('Enter');
      expect((await read).status()).toBe(200);
      await expect(ui.alert).toHaveCount(0);
      await expectAccountCartShows(page, server);
      await expectHeaderCount(page, 1);
    });

    await test.step('a failed merge keeps the guest lines and its merge id; Try again by keyboard merges exactly once', async () => {
      await signOutOfAccount(page);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      const calls = recordAccountCart(page);
      const outage = await failMerge(page);

      await signIn(page, customer.username, customer.password);
      await expect(page, 'a failed merge does not block sign-in').toHaveURL('/account');
      await expect.poll(outage.failed, 'the merge was attempted').toBeGreaterThanOrEqual(1);
      await openCart(page);
      await expect(more.mergeFailed).toBeVisible();
      await expect(more.mergeFailed).toHaveCount(1);
      await expect(more.mergeFailed).toHaveAttribute('role', 'alert');
      await expect(ui.tryAgain).toBeVisible();
      expect(await horizontalOverflow(page), 'the alert fits at 320 px').toBeLessThanOrEqual(0);
      await expectTallTargets([ui.main]);
      expect(await storedQuantities(page), 'the guest lines are kept').toEqual({ [a.id]: 1, [b.id]: 1 });
      expect(await storedMergeId(page), 'with the same merge id').toBe(mergeId);
      expect(storedAccountCart(customer.username), 'nothing was merged').toEqual({ lines: [[a.id, 1]], merges: 0 });
      await expect(ui.empty, 'a failed merge is never shown as an empty cart').toHaveCount(0);
      await expect.poll(() => ui.count(a.name), 'the account cart is still loaded and shown (E5)').toBe(1);
      await expect(ui.line(b.name), 'an unmerged guest line is not shown as saved').toHaveCount(0);
      await expectHeaderCount(page, 1);

      const before = outage.failed();
      await page.reload();
      await expect.poll(outage.failed).toBeGreaterThan(before);
      await expect(more.mergeFailed).toBeVisible();
      expect(await storedMergeId(page)).toBe(mergeId);
      expect(await storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
      const sent = calls.sent('POST', accountCartPaths.merges);
      expect(sent.length).toBeGreaterThanOrEqual(2);
      for (const attempt of sent) expect(attempt.body?.mergeId, 'every attempt carries the same merge id (E2)').toBe(mergeId);

      await outage.stop();
      await tabTo(page, ui.tryAgain);
      expect(await hasFocusRing(ui.tryAgain)).toBe(true);
      const merged = cartResponseWhere(page, isCartMerge);
      await page.keyboard.press('Enter');
      const response = await merged;
      expect(response.status()).toBe(200);
      const body = await response.json() as AccountCart;
      expect(body.merge).toMatchObject({ mergeId, replayed: false, merged: [a.id, b.id], capped: [], notMerged: [] });
      await expect(more.mergeFailed).toHaveCount(0);
      await expectNoGuestCart(page);
      await expect.poll(() => ui.count(a.name)).toBe(2);
      await expect.poll(() => ui.count(b.name)).toBe(1);
      expect(calls.merges(), 'exactly one merge was answered').toHaveLength(1);
      expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2], [b.id, 1]], merges: 1 });
      await page.reload();
      await expect.poll(() => ui.count(a.name), 'a reload does not merge again').toBe(2);
      expect(calls.merges()).toHaveLength(1);
    });

    await test.step('a failed update is text in the live region, and focus stays on the control that failed', async () => {
      const outage = await failAccountCart(page, isLineCommand);
      await tabTo(page, ui.increase(a.name));
      await page.keyboard.press('Enter');
      await expect(more.updateFailed.first()).toBeVisible();
      await expect(ui.increase(a.name), 'focus stays on the control that failed').toBeFocused();
      await expect.poll(() => ui.count(a.name), 'the optimistic change is undone').toBe(2);
      await expect(ui.increase(a.name)).toBeEnabled();
      await outage.stop();
    });

    await test.step('a merge the server applied but the browser never heard of is replayed, not doubled', async () => {
      await signOutOfAccount(page);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1 });
      const mergeId = (await storedMergeId(page))!;

      // The request reaches the server and is applied; the page then sees a dropped connection instead of the answer.
      const lost = await loseAccountCartAnswer(page, isCartMerge);
      try {
        await signIn(page, customer.username, customer.password);
        await expect(page).toHaveURL('/account');
        await lost.arrived(1);
        await expect.poll(() => storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3], [b.id, 1]], merges: 2 });
        expect(await storedMergeId(page), 'unanswered, so the guest cart is still stored').toBe(mergeId);
        await lost.stop();
        const replayed = cartResponseWhere(page, isCartMerge);
        await page.goto('/cart');
        const body = await (await replayed).json() as AccountCart;
        expect(body.merge, 'the second attempt is a replay').toMatchObject({ mergeId, replayed: true });
        await expectNoGuestCart(page);
        await expect.poll(() => ui.count(a.name), 'still 3, not 4').toBe(3);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3], [b.id, 1]], merges: 2 });
      } finally {
        await lost.stop();
      }
    });
  });

test('E2E-24-08 an account that starts closing mid-visit can read its cart but not change it, its controls stay focusable but do nothing, and a guest cart waits',
  { tag: ['@chrome-only', '@t24', '@t24-T5', '@t24-T7', '@t24-ui', '@a11y', '@security', '@cross-11-24', '@cross-24-25'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Closing ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} waiting`, '135.00');
    const d = await seedCartProduct(admin, category.id, `${word()} refused`, '40.00');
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
    const controls = [ui.decrease(a.name), ui.increase(a.name), ui.remove(a.name)];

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
        for (const control of controls) await expect(control, 'a closing account cannot change its cart').toBeDisabled();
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

      await test.step('+ on /cart is refused mid-visit: the reason shows, the quantity returns to the server value', async () => {
        await expect(cartCheckout(page).checkout, 'positive control: an active cart offers Checkout').toBeVisible();
        setAccountState(customer.username, 'CLOSURE_REQUESTED');
        const refused = cartResponseWhere(page, isLineCommand);
        await ui.increase(a.name).click();
        expect((await refused).status()).toBe(409);
        await expect(more.closing).toBeVisible();
        await expect(cartCheckout(page).anyCheckoutLink, 'a closing cart offers no Checkout (Ticket 25 plan 7.1)').toHaveCount(0);
        await expect.poll(() => ui.count(a.name), 'the optimistic change is undone').toBe(3);
        for (const control of controls) await expect(control).toBeDisabled();
        await expect(ui.busy).toHaveCount(0);
        await expect(more.updateFailed, 'a refusal is not shown as a failure').toHaveCount(0);
      });

      await test.step('the controls are aria-disabled, stay focusable and do nothing by keyboard at 320 px', async () => {
        await page.setViewportSize({ width: 320, height: 800 });
        for (const control of controls) {
          await expect(control, 'the state is exposed to assistive technology').toHaveAttribute('aria-disabled', 'true');
          await expect(control, 'and the control keeps its accessible name').toBeVisible();
        }
        await expectTargets(controls);
        await tabTo(page, ui.increase(a.name));
        const pressed = recordAccountCart(page);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await expect.poll(() => ui.count(a.name), 'an aria-disabled control does nothing').toBe(3);
        expect(pressed.sent('PUT', accountCartPaths.line(a.id)), 'and sends nothing').toEqual([]);
        await expect(more.closing.first(), 'the reason is visible text, not a colour or a title')
          .toHaveText(copyText(cartCopy.closing));
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        expect(storedAccountCart(customer.username).lines).toEqual([[a.id, 3], [b.id, 1]]);
      });

      // A new page load reads CLOSURE_REQUESTED, so the card and the Product page refuse in the browser without a 409.
      await test.step('after a new page load, Add on a card and on the Product page shows the reason and sends no write', async () => {
        const later = recordAccountCart(page);
        const read = cartResponseWhere(page, isCartRead);
        await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
        expect((await (await read).json() as AccountCart).accountState, 'the cart read carries the account state')
          .toBe('CLOSURE_REQUESTED');
        const card = storefront(page).card(d.name);
        const add = cardCart(card, d.name);
        await expect(add.add).toBeEnabled();
        await add.add.click();
        await expect(card).toContainText(copyText(cartCopy.closing));
        await expect(add.stepper).toHaveCount(0);
        await expect(add.add).toBeVisible();
        await expectHeaderCount(page, 2);

        await openStorefront(page, `/products/${d.id}`);
        await expect(productCart(page, d.name).add).toBeEnabled();
        await addFromProductPage(page, d.name, 1);
        await expect(page.getByRole('main').getByText(copyText(cartCopy.closing)).first()).toBeVisible();
        await expect(productCart(page, d.name).message(cartCopy.added)).toHaveCount(0);

        expect(later.calls.filter((call) => call.method !== 'GET'), 'no write was even attempted').toEqual([]);
        expect(storedAccountCart(customer.username), 'the server cart is unchanged')
          .toEqual({ lines: [[a.id, 3], [b.id, 1]], merges: 1 });
        expect(await storedRaw(page, cartStorageKey), 'a refused add is not kept as a guest line').toBeNull();
        expect((await account.rawGet()).status()).toBe(200);
      });
    } finally {
      setAccountState(customer.username, 'ACTIVE');
    }
  });

test('with sessionStorage blocked a guest can add, the in-memory cart merges at sign-in, and the account cart works without a page error',
  { tag: ['@t23', '@t24', '@t24-T7', '@a11y', '@compat', '@cross-23-24'] },
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Blocked ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} memory`, '40.00');
    const c = await seedCartProduct(admin, category.id, `${word()} added`, '50.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 2 }]);
    const errors = watchPageErrors(page);
    const calls = recordAccountCart(page);
    await blockSessionStorage(page);
    const ui = cartUi(page);
    const more = accountCartUi(page);

    await test.step('a guest adds within the page; client-side navigation keeps the line and sign-in merges it', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      const card = storefront(page).card(b.name);
      await addFromCard(card, b.name);
      await expect(cardCart(card, b.name).live).toContainText('Added to cart');
      await expectHeaderCount(page, 1);
      // Client-side navigation only: a full page load would lose the in-memory cart.
      await ui.headerLink.click();
      await expect(page).toHaveURL('/cart');
      await expect.poll(() => ui.count(b.name)).toBe(1);
      await more.signInLink.click();
      await expect(page).toHaveURL('/sign-in');
      const merged = cartResponseWhere(page, isCartMerge);
      await page.getByLabel('Mobile, email or username').fill(customer.username);
      await page.getByLabel('Password').fill(customer.password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL('/account');
      expect((await merged).status()).toBe(200);
      await expect.poll(account.quantities).toEqual({ [a.id]: 2, [b.id]: 1 });
      expect(calls.merges(), 'one merge of the in-memory lines').toHaveLength(1);

      await ui.headerLink.click();
      await expect(page).toHaveURL('/cart');
      await expect.poll(() => ui.count(b.name)).toBe(1);
      await page.reload();
      await expect.poll(() => ui.count(b.name), 'the merged line is on the server, so a reload keeps it').toBe(1);
      expect(calls.merges(), 'and nothing is merged twice').toHaveLength(1);
    });

    await test.step('the account cart works fully without storage', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await expect.poll(cardCart(storefront(page).card(a.name), a.name).count).toBe(2);
      await addFromCard(storefront(page).card(c.name), c.name);
      await expect.poll(account.quantities).toEqual({ [a.id]: 2, [b.id]: 1, [c.id]: 1 });
      await page.reload();
      await expect.poll(cardCart(storefront(page).card(c.name), c.name).count, 'the line survives a reload without storage')
        .toBe(1);
      await openCart(page);
      await expectAccountCartShows(page, await account.get());
      await ui.remove(a.name).click();
      await expect.poll(account.quantities).toEqual({ [b.id]: 1, [c.id]: 1 });
      await expectHeaderCount(page, 2);
    });
    expect(errors, 'no uncaught page error').toEqual([]);
  });
