import { createCategory, expect, token } from './catalogSupport';
import {
  addFromCard, cartApi, cartCopy, cartRoute, cartUi, expectCartShows, failQuote, holdQuote, openCart, quoteResponseWhere,
  seedCartProduct, stepperCount, storedQuantities, test,
} from './cartSupport';
import { assertAwayFromDhakaMidnight } from './discountSupport';
import { copyText, word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { apiUrl } from './testApi';

/**
 * Ticket 23 E2E-23-06: `/cart` while the quote is slow or fails (E13). `holdQuote` shows the loading state with the
 * stored lines; `failQuote` shows the error state that keeps each line's stored name, Sale Unit and quantity and hides
 * every price; **Try again** recovers once the route lets requests through. The real database outage is the backend
 * Rec-2. Written test-first: fails on the missing Add button on the category card.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t23', '@t23-T5', '@t23-ui', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

test('E2E-23-06 a slow quote shows loading and a failed quote keeps the lines without prices until Try again', t5('@recovery'),
  async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Outage ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} slow`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} boxed`, '1150.00', null, { saleUnit: 'Box of 50 strips' });
    const view = storefront(page);
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(view.card(a.name), a.name);
    await addFromCard(view.card(b.name), b.name);
    await expect.poll(() => storedQuantities(page)).toEqual({ [a.id]: 1, [b.id]: 1 });
    const quote = await cartApi(api).quote([{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }]);
    const ui = cartUi(page);

    const barrier = await holdQuote(page);
    try {
      await openCart(page);
      await barrier.held;
      await expect(ui.loading, 'the loading text while the quote is pending').toBeVisible();
      await expect(ui.main, 'no price before the quote').not.toContainText('৳');
    } finally {
      barrier.release();
    }
    await barrier.settled;
    await expectCartShows(page, quote);
    await expect(ui.busy).toHaveCount(0);
    await page.unroute(apiUrl + cartRoute);

    await failQuote(page, 1);
    await page.reload();
    await expect(ui.alert, 'the quote error').toBeVisible();
    await expect(ui.alert).toHaveText(copyText(cartCopy.quoteFailed));
    await expect(ui.lines).toHaveCount(2);
    for (const name of [a.name, b.name]) {
      await expect(ui.line(name)).toBeVisible();
      await expect.poll(() => stepperCount(ui.line(name)), 'the stored quantity').toBe(1);
    }
    await expect(ui.line(a.name)).toContainText('Strip of 10 tablets');
    await expect(ui.line(b.name)).toContainText('Box of 50 strips');
    await expect(ui.main, 'prices and totals are hidden on error').not.toContainText('৳');
    await expect(ui.main).not.toContainText(taka(quote.summary.items));
    await expect(ui.tryAgain).toBeVisible();

    const retried = quoteResponseWhere(page);
    await ui.tryAgain.click();
    expect((await retried).status(), 'Try again sends a new quote').toBe(200);
    await expectCartShows(page, quote);
    await expect(ui.alert).toHaveCount(0);
    expect(await storedQuantities(page), 'the failure changed no quantity').toEqual({ [a.id]: 1, [b.id]: 1 });
  });
