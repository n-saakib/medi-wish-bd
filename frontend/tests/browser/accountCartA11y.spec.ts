import { createCategory, expect, tabTo, token } from './catalogSupport';
import {
  accountCartApi, accountCartUi, addFromCard, blockSessionStorage, cardCart, cartCopy, cartResponseWhere, cartUi,
  deactivateProduct, expectAccountCartShows, expectHeaderCount, expectTargets, failAccountCart, failMerge, holdAccountCart,
  horizontalOverflow, isCartMerge, isCartRead, isLineCommand, openCart, productCart, recordAccountCart, repriceProduct,
  seedCartProduct, signInWithCart, storedAccountCart, storedQuantities, test, watchPageErrors,
} from './cartSupport';
import { cartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { setAccountState } from './profileSupport';
import { copyText, expectTallTargets, hasFocusRing, word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';

/**
 * Ticket 24 T7 accessibility and compatibility: the `/cart` notices at 320 px and 1280 px, the single live region, the
 * alert role and keyboard path of both failure states, the read-only closing state, the busy Add button, focus after
 * Remove in account mode, the guest "Sign in" link, and a browser that blocks `sessionStorage` (signed in, and as a
 * guest who then signs in). Runs in Chrome and Edge like every browser spec. The project has no axe helper.
 * Written test-first: each test fails where it first seeds through the account-cart API or waits for the merge.
 */
const t7 = (...extra: string[]) => ({ tag: ['@t24', '@t24-T7', '@a11y', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

test('every notice fits at 320 px and 1280 px and is announced through one live region', t7('@t24-ui', '@cross-24-25'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Notices ${token()}`);
    const longUnit = 'Box of 50 strips of 10 film-coated tablets';
    const capped = await seedCartProduct(admin, category.id, `${word()} Paracetamol Extended Release 665 mg`, '10.00', null,
      { saleUnit: longUnit });
    const repriced = await seedCartProduct(admin, category.id, `${word()} repriced`, '50.00');
    const gone = await seedCartProduct(admin, category.id, `${word()} retired`, '20.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: capped.id, quantity: 98 }]);
    await openStorefront(page, `/categories/${category.id}`);
    for (const product of [capped, repriced, gone]) await addFromCard(storefront(page).card(product.name), product.name);
    await cardCart(storefront(page).card(capped.name), capped.name).increase.click();
    await expect.poll(() => storedQuantities(page)).toEqual({ [capped.id]: 2, [repriced.id]: 1, [gone.id]: 1 });
    await repriceProduct(admin, repriced.id, '60.00');
    await deactivateProduct(admin, gone.id);
    const ui = cartUi(page);
    const more = accountCartUi(page);

    await page.setViewportSize({ width: 320, height: 800 });
    await signInWithCart(page, customer);
    await openCart(page);
    await expect(more.mergeCapped(longUnit, capped.name)).toBeVisible();
    await expect(more.mergeUnavailable(gone.name)).toBeVisible();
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

    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await horizontalOverflow(page), `no horizontal scroll at ${width} px`).toBeLessThanOrEqual(0);
      for (const notice of [more.mergeCapped(longUnit, capped.name), more.mergeUnavailable(gone.name),
        ui.notice(repriced.name, '60.00', '50.00')]) {
        await expect(notice).toBeVisible();
        const box = (await notice.boundingBox())!;
        expect(box.x, `a notice starts inside the page at ${width} px`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `a notice ends inside the page at ${width} px`).toBeLessThanOrEqual(width + 1);
      }
      await expectTallTargets([ui.main]);
      await expectTargets([ui.remove(capped.name), ui.decrease(capped.name), ui.increase(repriced.name),
        cartCheckout(page).checkout]);
    }
  });

test('a failed cart read and a failed merge are alerts whose Try again works by keyboard', t7('@t24-ui', '@outage'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Alert ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} alert`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} guest`, '40.00');
    const customer = await registerThroughApi(api);
    await accountCartApi(api, customer).seed([{ productId: a.id, quantity: 1 }]);
    const ui = cartUi(page);
    const more = accountCartUi(page);

    await test.step('the merge alert', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(b.name), b.name);
      const outage = await failMerge(page);
      await signIn(page, customer.username, customer.password);
      await expect(page).toHaveURL('/account');
      await page.setViewportSize({ width: 320, height: 800 });
      await openCart(page);
      await expect(more.mergeFailed).toBeVisible();
      await expect(more.mergeFailed).toHaveAttribute('role', 'alert');
      expect(await horizontalOverflow(page), 'the alert fits at 320 px').toBeLessThanOrEqual(0);
      await expectTallTargets([ui.main]);
      await tabTo(page, ui.tryAgain);
      expect(await hasFocusRing(ui.tryAgain)).toBe(true);
      await outage.stop();
      const merged = cartResponseWhere(page, isCartMerge);
      await page.keyboard.press('Enter');
      expect((await merged).status()).toBe(200);
      await expect(more.mergeFailed).toHaveCount(0);
      await expect.poll(() => ui.count(b.name)).toBe(1);
    });

    await test.step('the load alert', async () => {
      const outage = await failAccountCart(page, isCartRead);
      await page.goto('/cart');
      await expect(more.loadFailed).toBeVisible();
      await expect(ui.alert, 'one alert, not two').toHaveCount(1);
      await expect(ui.alert).toHaveText(copyText(cartCopy.loadFailed));
      await expectTallTargets([ui.main]);
      await tabTo(page, ui.tryAgain);
      expect(await hasFocusRing(ui.tryAgain)).toBe(true);
      await outage.stop();
      const read = cartResponseWhere(page, isCartRead);
      await page.keyboard.press('Enter');
      expect((await read).status()).toBe(200);
      await expect(ui.alert).toHaveCount(0);
      await expect(ui.lines).toHaveCount(2);
    });

    await test.step('a failed update is text in the live region, and the controls keep their names', async () => {
      const outage = await failAccountCart(page, isLineCommand);
      await tabTo(page, ui.increase(a.name));
      await page.keyboard.press('Enter');
      await expect(more.updateFailed.first()).toBeVisible();
      await expect(ui.increase(a.name), 'focus stays on the control that failed').toBeFocused();
      await expect.poll(() => ui.count(a.name)).toBe(1);
      await expect(ui.increase(a.name)).toBeEnabled();
      await outage.stop();
    });
  });

test('a closing account\'s controls are aria-disabled, stay focusable and the reason is text', t7('@t24-ui', '@cross-11-24', '@cross-24-25'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Closing ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
    const customer = await registerThroughApi(api);
    await accountCartApi(api, customer).seed([{ productId: a.id, quantity: 2 }]);
    const ui = cartUi(page);
    const more = accountCartUi(page);
    await signInWithCart(page, customer);
    await page.setViewportSize({ width: 320, height: 800 });
    await openCart(page);
    await expect.poll(() => ui.count(a.name)).toBe(2);
    await expect(cartCheckout(page).checkout, 'positive control: an active cart offers Checkout').toBeVisible();
    setAccountState(customer.username, 'CLOSURE_REQUESTED');
    try {
      await ui.increase(a.name).click();
      await expect(more.closing).toBeVisible();
      await expect(cartCheckout(page).anyCheckoutLink, 'a closing cart offers no Checkout (Ticket 25 plan 7.1)').toHaveCount(0);
      const controls = [ui.decrease(a.name), ui.increase(a.name), ui.remove(a.name)];
      for (const control of controls) {
        await expect(control, 'the state is exposed to assistive technology').toHaveAttribute('aria-disabled', 'true');
        await expect(control, 'and the control keeps its accessible name').toBeVisible();
      }
      await expectTargets(controls);
      await tabTo(page, ui.increase(a.name));
      const refused = recordAccountCart(page);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await expect.poll(() => ui.count(a.name), 'an aria-disabled control does nothing').toBe(2);
      expect(refused.sent('PUT', `/api/user/me/cart/lines/${a.id}`), 'and sends nothing').toEqual([]);
      await expect(more.closing.first(), 'the reason is visible text, not a colour or a title').toHaveText(copyText(cartCopy.closing));
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(storedAccountCart(customer.username).lines).toEqual([[a.id, 2]]);
    } finally {
      setAccountState(customer.username, 'ACTIVE');
    }
  });

test('while the account cart loads, Add is disabled and aria-busy on a card and the Product page', t7('@t24-ui'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Busy ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} busy`, '30.00');
    const customer = await registerThroughApi(api);
    await signInWithCart(page, customer);
    const held = await holdAccountCart(page, isCartRead);
    try {
      await page.goto(`/categories/${category.id}`);
      await held.arrived(1);
      const add = cardCart(storefront(page).card(p.name), p.name).add;
      await expect(add).toBeDisabled();
      await expect(add).toHaveAttribute('aria-busy', 'true');
      await expect(add, 'the button keeps its name while busy').toHaveAccessibleName(cartCopy.addLabel(p.name));
      await expectTargets([add]);
      await page.goto(`/products/${p.id}`);
      const form = productCart(page, p.name);
      await expect(form.add).toBeDisabled();
      await expect(form.add).toHaveAttribute('aria-busy', 'true');
      held.release();
      await expect(form.add).toBeEnabled();
      await expect(form.add).not.toHaveAttribute('aria-busy', 'true');
      await tabTo(page, form.add);
      await page.keyboard.press('Enter');
      await expect(form.message(cartCopy.added)).toBeVisible();
      await expect.poll(() => storedAccountCart(customer.username).lines).toEqual([[p.id, 1]]);
    } finally {
      held.release();
      await held.stop();
    }
  });

test('in account mode focus after Remove goes to the next Remove, else the previous one, else the empty heading',
  t7('@t24-ui'), async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Focus ${token()}`);
    const products = [];
    for (const [index, label] of ['one', 'two', 'three'].entries()) {
      products.push(await seedCartProduct(admin, category.id, `${word()} ${label}`, `${10 + index}.00`));
    }
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed(products.map((product) => ({ productId: product.id, quantity: 1 })));
    const ui = cartUi(page);
    await signInWithCart(page, customer);
    await openCart(page);
    await expect(ui.lines).toHaveCount(3);
    const [one, two, three] = products.map((product) => product.name);

    await tabTo(page, ui.remove(two));
    expect(await hasFocusRing(ui.remove(two))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(ui.remove(three), 'the next line').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui.remove(one), 'else the previous line').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui.empty, 'else the empty-state heading').toBeFocused();
    await expect(ui.startShopping).toBeVisible();
    await expect.poll(account.quantities).toEqual({});
    await expectHeaderCount(page, 0);
  });

test('the guest "Sign in" link is a 44 px keyboard target with the focus ring and fits at 320 px', t7('@t24-ui'),
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Prompt ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} prompt`, '30.00');
    await page.setViewportSize({ width: 320, height: 800 });
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(p.name), p.name);
    const more = accountCartUi(page);
    await openCart(page);
    await expect(more.signInToSave).toBeVisible();
    await tabTo(page, more.signInLink);
    expect(await hasFocusRing(more.signInLink)).toBe(true);
    await expectTallTargets([cartUi(page).main]);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/sign-in');

    // An empty guest cart has nothing to save, so it shows no prompt.
    await page.evaluate(() => sessionStorage.clear());
    await openCart(page);
    await expect(cartUi(page).empty).toBeVisible();
    await expect(more.signInToSave).toHaveCount(0);
  });

test('with sessionStorage blocked the account cart works fully and raises no page error', t7('@compat'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Blocked ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} added`, '40.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    await account.seed([{ productId: a.id, quantity: 2 }]);
    const errors = watchPageErrors(page);
    await blockSessionStorage(page);
    const ui = cartUi(page);

    await signInWithCart(page, customer);
    await openStorefront(page, `/categories/${category.id}`);
    await expect.poll(cardCart(storefront(page).card(a.name), a.name).count).toBe(2);
    await addFromCard(storefront(page).card(b.name), b.name);
    await expect.poll(account.quantities).toEqual({ [a.id]: 2, [b.id]: 1 });
    await page.reload();
    await expect.poll(cardCart(storefront(page).card(b.name), b.name).count, 'the line survives a reload without storage').toBe(1);
    await openCart(page);
    await expectAccountCartShows(page, await account.get());
    await ui.remove(a.name).click();
    await expect.poll(account.quantities).toEqual({ [b.id]: 1 });
    await expectHeaderCount(page, 1);
    expect(errors, 'no uncaught error').toEqual([]);
  });

test('with sessionStorage blocked a guest\'s in-memory cart is merged at sign-in', t7('@compat', '@cross-23-24'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Memory ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} memory`, '30.00');
    const customer = await registerThroughApi(api);
    const account = accountCartApi(api, customer);
    const errors = watchPageErrors(page);
    const calls = recordAccountCart(page);
    await blockSessionStorage(page);
    const ui = cartUi(page);
    const more = accountCartUi(page);

    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(p.name), p.name);
    // Client-side navigation only: a full page load would lose the in-memory cart.
    await ui.headerLink.click();
    await expect(page).toHaveURL('/cart');
    await expect.poll(() => ui.count(p.name)).toBe(1);
    await more.signInLink.click();
    await expect(page).toHaveURL('/sign-in');
    const merged = cartResponseWhere(page, isCartMerge);
    await page.getByLabel('Mobile, email or username').fill(customer.username);
    await page.getByLabel('Password').fill(customer.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL('/account');
    expect((await merged).status()).toBe(200);
    await expect.poll(account.quantities).toEqual({ [p.id]: 1 });
    expect(calls.merges(), 'one merge of the in-memory lines').toHaveLength(1);

    await ui.headerLink.click();
    await expect(page).toHaveURL('/cart');
    await expect.poll(() => ui.count(p.name)).toBe(1);
    await page.reload();
    await expect.poll(() => ui.count(p.name), 'the merged line is on the server, so a reload keeps it').toBe(1);
    expect(calls.merges(), 'and nothing is merged twice').toHaveLength(1);
    expect(errors, 'no uncaught error').toEqual([]);
  });
