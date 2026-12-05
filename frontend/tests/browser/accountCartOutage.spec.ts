import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, accountCartUi, addFromCard, cardCart, cartCopy, cartQuantities, cartResponseWhere,
  cartUi, expectAccountCartShows, expectHeaderCount, expectNoGuestCart, failAccountCart, failMerge, holdAccountCart,
  isCartMerge, isCartRead, isLineCommand, loadWithAccountCart, loseAccountCartAnswer, openCart, productCart, recordAccountCart, seedCartProduct, signInWithCart,
  storedAccountCart, storedMergeId, storedQuantities, test, type AccountCart,
} from './cartSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { copyText, word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';

/**
 * Ticket 24 E2E-24-07: what the Customer sees when the account cart cannot be reached. The failures are network errors
 * injected for this page's cart requests only (`failAccountCart`), and slow answers are held after the server applied
 * them (`holdAccountCart`); the jar and PostgreSQL stay up for the other workers and for the server-side assertions.
 *
 * Written test-first: before the feature no merge request is ever sent, so each test fails where it first waits for one
 * of the cart requests or for the alert.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t24', '@t24-T5', '@t24-ui', '@outage', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

test.describe('E2E-24-07 failures keep the cart and offer a retry', () => {
  test('E2E-24-07 a failed merge keeps the guest lines and its merge id; Try again merges exactly once',
    t5('@cross-23-24'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Outage ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} waiting`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 1 }]);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await addFromCard(storefront(page).card(b.name), b.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      const calls = recordAccountCart(page);
      const ui = cartUi(page);
      const more = accountCartUi(page);

      const outage = await failMerge(page);
      await test.step('the merge fails: an alert with Try again, the guest lines stay in the tab', async () => {
        await signIn(page, customer.username, customer.password);
        await expect(page, 'a failed merge does not block sign-in').toHaveURL('/account');
        await expect.poll(outage.failed, 'the merge was attempted').toBeGreaterThanOrEqual(1);
        await openCart(page);
        await expect(more.mergeFailed).toBeVisible();
        await expect(more.mergeFailed).toHaveCount(1);
        await expect(ui.tryAgain).toBeVisible();
        expect(await storedQuantities(page), 'the guest lines are kept').toEqual({ [a.id]: 1, [b.id]: 1 });
        expect(await storedMergeId(page), 'with the same merge id').toBe(mergeId);
        expect(storedAccountCart(customer.username), 'nothing was merged').toEqual({ lines: [[a.id, 1]], merges: 0 });
        await expect(ui.empty, 'a failed merge is never shown as an empty cart').toHaveCount(0);
        await expect.poll(() => ui.count(a.name), 'the account cart is still loaded and shown (E5)').toBe(1);
        await expect(ui.line(b.name), 'an unmerged guest line is not shown as saved').toHaveCount(0);
        await expectHeaderCount(page, 1);
      });

      await test.step('a reload retries with the same merge id and fails again without losing anything', async () => {
        const before = outage.failed();
        await page.reload();
        await expect.poll(outage.failed).toBeGreaterThan(before);
        await expect(more.mergeFailed).toBeVisible();
        expect(await storedMergeId(page)).toBe(mergeId);
        expect(await storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
        const sent = calls.sent('POST', accountCartPaths.merges);
        expect(sent.length).toBeGreaterThanOrEqual(2);
        for (const attempt of sent) expect(attempt.body?.mergeId, 'every attempt carries the same merge id (E2)').toBe(mergeId);
      });

      await test.step('Try again merges once: the alert goes, the lines are summed, guest storage is removed', async () => {
        await outage.stop();
        const merged = cartResponseWhere(page, isCartMerge);
        await ui.tryAgain.click();
        const body = await (await merged).json() as AccountCart;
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
    });

  test('E2E-24-07 a merge the server applied but the browser never heard of is replayed, not doubled',
    t5('@cross-23-24', '@regression'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Lost ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} once`, '30.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(a.name), a.name);
      await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1 });
      const mergeId = (await storedMergeId(page))!;
      const ui = cartUi(page);

      // The request reaches the server and is applied; the page then sees a dropped connection instead of the answer.
      const lost = await loseAccountCartAnswer(page, isCartMerge);
      try {
        await signIn(page, customer.username, customer.password);
        await expect(page).toHaveURL('/account');
        await lost.arrived(1);
        await expect.poll(() => storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3]], merges: 1 });
        expect(await storedMergeId(page), 'unanswered, so the guest cart is still stored').toBe(mergeId);
        await lost.stop();
        const replayed = cartResponseWhere(page, isCartMerge);
        await page.goto('/cart');
        const body = await (await replayed).json() as AccountCart;
        expect(body.merge, 'the second attempt is a replay').toMatchObject({ mergeId, replayed: true });
        await expectNoGuestCart(page);
        await expect.poll(() => ui.count(a.name), 'still 3, not 4').toBe(3);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 3]], merges: 1 });
      } finally {
        await lost.stop();
      }
    });

  test('E2E-24-07 a failed cart read shows an alert with Try again, never an empty cart',
    t5(), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Read ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} unread`, '30.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      const server = await account.seed([{ productId: a.id, quantity: 2 }]);
      const ui = cartUi(page);
      const more = accountCartUi(page);
      await signInWithCart(page, customer);

      const outage = await failAccountCart(page, isCartRead);
      await page.goto('/cart');
      await expect(more.loadFailed).toBeVisible();
      await expect(ui.tryAgain).toBeVisible();
      await expect(ui.empty, 'a failed read is not an empty cart').toHaveCount(0);
      await expect(ui.lines).toHaveCount(0);
      await expect(ui.main, 'no stale line').not.toContainText(a.name);
      await expectHeaderCount(page, 0);
      expect(outage.failed()).toBeGreaterThanOrEqual(1);

      await test.step('while the read fails, a card shows no saved quantity and the tab stores no line', async () => {
        await openStorefront(page, `/categories/${category.id}`);
        const controls = cardCart(storefront(page).card(a.name), a.name);
        await expect(controls.add, 'the card is rendered').toBeVisible();
        await expect(controls.stepper, 'an unknown cart shows no stepper').toHaveCount(0);
        expect(await storedQuantities(page)).toEqual({});
      });

      await test.step('Try again loads the cart', async () => {
        await page.goto('/cart');
        await expect(more.loadFailed).toBeVisible();
        await outage.stop();
        const read = cartResponseWhere(page, isCartRead);
        await ui.tryAgain.click();
        expect((await read).status()).toBe(200);
        await expect(more.loadFailed).toHaveCount(0);
        await expectAccountCartShows(page, server);
        await expectHeaderCount(page, 1);
      });
    });

  test('E2E-24-07 a failed line command restores the server quantity and says the cart was not updated',
    t5(), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Write ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} steady`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} unadded`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      const server = await account.seed([{ productId: a.id, quantity: 2 }]);
      const ui = cartUi(page);
      const more = accountCartUi(page);
      await signInWithCart(page, customer);
      await openCart(page);
      await expectAccountCartShows(page, server);

      const outage = await failAccountCart(page, isLineCommand);
      await test.step('+ and Remove on /cart fail: the line returns to 2 and the message shows', async () => {
        await ui.increase(a.name).click();
        await expect(more.updateFailed.first()).toBeVisible();
        await expect.poll(() => ui.count(a.name), 'the optimistic 3 is undone').toBe(2);
        await expect(ui.busy).toHaveCount(0);
        await ui.remove(a.name).click();
        await expect.poll(outage.failed).toBeGreaterThanOrEqual(2);
        await expect(ui.line(a.name), 'a failed Remove keeps the line').toHaveCount(1);
        await expect.poll(() => ui.count(a.name)).toBe(2);
        await expect(ui.increase(a.name), 'the controls work again').toBeEnabled();
        await expectAccountCartShows(page, server);
      });

      await test.step('Add on a card and on the Product page fail the same way; nothing becomes a guest line', async () => {
        await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
        const card = storefront(page).card(b.name);
        const controls = cardCart(card, b.name);
        await expect(controls.add).toBeEnabled();
        await controls.add.click();
        await expect(card).toContainText(copyText(cartCopy.updateFailed));
        await expect(controls.stepper).toHaveCount(0);
        await expect(controls.add).toBeEnabled();
        await loadWithAccountCart(page, () => openStorefront(page, `/products/${b.id}`));
        const form = productCart(page, b.name);
        await expect(form.add).toBeEnabled();
        await form.add.click();
        await expect(page.getByRole('main').getByText(copyText(cartCopy.updateFailed)).first()).toBeVisible();
        await expect(form.message(cartCopy.added)).toHaveCount(0);
        expect(await storedQuantities(page), 'a failed account add is not saved in the tab').toEqual({});
        await expectHeaderCount(page, 1);
      });

      await test.step('the server cart never changed; after the outage the same control works', async () => {
        expect(cartQuantities(await account.get())).toEqual([[a.id, 2]]);
        await outage.stop();
        await openCart(page);
        await ui.increase(a.name).click();
        await expect.poll(account.quantities).toEqual({ [a.id]: 3 });
        await expect.poll(() => ui.count(a.name)).toBe(3);
        await expect(more.updateFailed).toHaveCount(0);
      });
    });

  test('E2E-24-07 while the account cart is loading, /cart shows loading, Add is busy and the header shows no count',
    t5('@a11y'), async ({ page, actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Slow ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} slow`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} other`, '135.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      const server = await account.seed([{ productId: a.id, quantity: 2 }]);
      const ui = cartUi(page);
      await signInWithCart(page, customer);

      const held = await holdAccountCart(page, isCartRead);
      try {
        await test.step('/cart: loading text, no empty state and no line', async () => {
          await page.goto('/cart');
          await held.arrived(1);
          await expect(ui.loading).toBeVisible();
          await expect(ui.empty, 'loading is not empty').toHaveCount(0);
          await expect(ui.lines).toHaveCount(0);
          await expectHeaderCount(page, 0);
        });

        await test.step('a card and the Product page: Add is disabled and busy, never a guest add', async () => {
          await openStorefront(page, `/categories/${category.id}`);
          for (const product of [a, b]) {
            const controls = cardCart(storefront(page).card(product.name), product.name);
            await expect(controls.add).toBeDisabled();
            await expect(controls.add).toHaveAttribute('aria-busy', 'true');
            await expect(controls.stepper).toHaveCount(0);
          }
          await openStorefront(page, `/products/${b.id}`);
          await expect(productCart(page, b.name).add).toBeDisabled();
          await expect(productCart(page, b.name).add).toHaveAttribute('aria-busy', 'true');
          expect(await storedQuantities(page)).toEqual({});
        });

        await test.step('once the answer arrives the controls show the account cart', async () => {
          await page.goto('/cart');
          await expect(ui.loading).toBeVisible();
          held.release();
          await expectAccountCartShows(page, server);
          await expect(ui.loading).toHaveCount(0);
          await expectHeaderCount(page, 1);
          await openStorefront(page, `/categories/${category.id}`);
          await expect.poll(cardCart(storefront(page).card(a.name), a.name).count).toBe(2);
          await expect(cardCart(storefront(page).card(b.name), b.name).add).toBeEnabled();
        });
      } finally {
        held.release();
      }
    });
});
