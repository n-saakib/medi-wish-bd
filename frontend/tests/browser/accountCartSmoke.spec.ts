import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, addFromProductPage, cartCopy, cartUi, expectAccountCartError, expectHeaderCount,
  expectNoGuestCart, openCart, productCart, seedCartProduct, signInWithCart, storedQuantities, test,
} from './cartSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { word } from './searchSupport';
import { openStorefront, taka } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 24 T7 smoke: one Product and one Customer — a guest add, sign-in, and `/cart` showing the merged line at the
 * API price — plus one refusal (the cart without a token). The timer covers the test body after seeding, not the
 * build or global setup, and must stay under 30 s. Written test-first: fails where the guest cart should have left the
 * tab's storage after sign-in.
 */
const smoke = { tag: ['@t24', '@t24-T7', '@smoke'] };

test.beforeEach(() => assertAwayFromDhakaMidnight());

test('account cart smoke: a guest line is in the account cart after sign-in, and the cart needs a token', smoke,
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Smoke ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} smoke`, '45.50');
    const customer = await registerThroughApi(api);
    const started = Date.now();

    await openStorefront(page, `/products/${p.id}`);
    await addFromProductPage(page, p.name, 2);
    await expect(productCart(page, p.name).message(cartCopy.added)).toBeVisible();
    await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 2 });
    await signInWithCart(page, customer);
    await expectNoGuestCart(page);
    const server = await accountCartApi(api, customer).get();
    expect([server.cart.lines[0].quantity, server.cart.lines[0].price!.price, server.cart.lines[0].lineTotal])
      .toEqual([2, '45.50', '91.00']);
    await openCart(page);
    await expect(cartUi(page).line(p.name)).toContainText(taka('45.50'));
    await expect(cartUi(page).line(p.name)).toContainText(taka('91.00'));
    await expectHeaderCount(page, 1);
    await expectAccountCartError(await api.get(`${apiUrl}${accountCartPaths.cart}`), 401, 'AUTHENTICATION_REQUIRED');

    expect(Date.now() - started, 'smoke body under 30 s').toBeLessThan(30_000);
  });
