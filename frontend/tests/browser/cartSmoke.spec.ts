import { createCategory, expect, token } from './catalogSupport';
import {
  addFromProductPage, cartApi, cartCopy, cartUi, expectCartRejected, expectHeaderCount, openCart, productCart,
  seedCartProduct, storedQuantities, test,
} from './cartSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { word } from './searchSupport';
import { openStorefront, taka } from './storefrontSupport';

/**
 * Ticket 23 T7 smoke: one Product page → Add to cart → `/cart` with the API price, and one rejected quote. The timer
 * covers the test body after seeding, not the build or global setup, and must stay under 30 s. Written test-first:
 * fails on the missing Add to cart button.
 */
const smoke = { tag: ['@t23', '@t23-T7', '@smoke'] };

test.beforeEach(() => assertAwayFromDhakaMidnight());

test('cart smoke: a Product added on its page is on /cart at the API price, and quantity 0 is refused', smoke,
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Smoke ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} smoke`, '45.50');
    const started = Date.now();

    await openStorefront(page, `/products/${p.id}`);
    await addFromProductPage(page, p.name, 1);
    await expect(productCart(page, p.name).message(cartCopy.added)).toBeVisible();
    await expectHeaderCount(page, 1);
    await expect.poll(() => storedQuantities(page)).toEqual({ [p.id]: 1 });
    const quote = await cartApi(api).quote([{ productId: p.id, quantity: 1 }]);
    expect(quote.lines[0].price!.price).toBe('45.50');
    await openCart(page);
    await expect(cartUi(page).line(p.name)).toContainText(taka(quote.lines[0].price!.price));
    await expectCartRejected(await cartApi(api).raw({ lines: [{ productId: p.id, quantity: 0 }] }));

    expect(Date.now() - started, 'smoke body under 30 s').toBeLessThan(30_000);
  });
