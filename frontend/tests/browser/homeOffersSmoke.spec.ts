import { ApiActor, createCategory, expect, sendJson, test, token } from './catalogSupport';
import { discountApi, discountDraft, expectDiscountError } from './discountSupport';
import { discountedProducts, homeOffers, offerProduct, resetOffers } from './homeOffersSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 18 T7 smoke (E2E-18-21, 22): an Admin's Discount reaches the homepage and the card opens the Product at the
 * same price; a Moderator or a guest cannot add an offer. Leaves one image-less offer active (no cleanup, house rule).
 */
const t7 = (cross: string[] = []) => ({ tag: ['@t18', '@t18-T7', '@t18-ui', '@smoke', ...cross] });

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try { await resetOffers(await ApiActor.open(http, 'admin')); } finally { await http.dispose(); }
});

test('E2E-18-21 Smoke: an Admin\'s Discount shows on home and the card opens the Product at the same price', t7(),
  async ({ actors, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const started = Date.now();
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Smoke ${mark}`);
    const only = await offerProduct(admin, category.id, `Smoke ${mark} only`, '120.00');
    await discountApi(admin).create(discountDraft('PRODUCT', only.id, { kind: 'PERCENTAGE', value: '10' }));

    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(1);
    await expect(offers.card(only.name).locator('.price')).toHaveText('৳108.00');
    await expect(offers.card(only.name).locator('.badge-sale')).toHaveText('10% OFF');
    await offers.nameLinks.first().click();
    await expect(page).toHaveURL(`/products/${only.id}`);
    await expect(view.price.first()).toHaveText('৳108.00');
    expect(Date.now() - started, 'the smoke path, seeding included, under 30 s').toBeLessThan(30_000);
  });

test('E2E-18-22 Smoke: a Moderator cannot create a Discount, so only the Admin\'s offer shows', t7(['@cross-16-18']),
  async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Denied ${mark}`);
    const mine = await offerProduct(admin, category.id, `Denied ${mark} admin`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', mine.id));
    const theirs = await offerProduct(admin, category.id, `Denied ${mark} moderator`, '100.00');

    const moderator = await actors('moderator');
    await expectDiscountError(await moderator.post('/api/staff/discounts', discountDraft('PRODUCT', theirs.id, { value: '50' })),
      403, 'ACCESS_DENIED');
    await expectDiscountError(await sendJson(api, 'POST', '/api/staff/discounts',
      discountDraft('PRODUCT', theirs.id, { value: '50' })), 401, 'AUTHENTICATION_REQUIRED');

    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([mine.name]);
    await expect(offers.card(mine.name).locator('.price')).toHaveText('৳90.00');
    await expect(offers.card(theirs.name)).toHaveCount(0);
    expect((await discountedProducts(api)).map((card) => card.id)).toEqual([mine.id]);
  });
