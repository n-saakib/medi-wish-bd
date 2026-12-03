import { ApiActor, createCategory, expect, test, token, updateProduct } from './catalogSupport';
import { discountApi, discountDraft } from './discountSupport';
import { discountedProducts, homeOffers, offerProduct, offersRead, resetOffers } from './homeOffersSupport';
import {
  apiLog, expectPublicJson, expectPublicNotFound, injection, openStorefront, publicApi, serverHtml, storefront,
  watchForInjection,
} from './storefrontSupport';
import { apiUrl } from './testApi';

/**
 * Ticket 18 T6 browser regression (E2E-18-13…15): Product and Category Discounts never stack on the Offers card, a
 * Discount never brings back a deactivated Product, and the offers list and home HTML expose public fields only.
 */
const t6 = (cross: string[] = []) => ({ tag: ['@t18', '@t18-T6', '@t18-ui', '@regression', ...cross] });

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try { await resetOffers(await ApiActor.open(http, 'admin')); } finally { await http.dispose(); }
});

test('E2E-18-13 R1: Product and Category Discounts never stack; one card, the single greater saving',
  t6(['@cross-16-18']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Stack ${mark}`);
    await discountApi(admin).create(discountDraft('CATEGORY', category.id, { kind: 'PERCENTAGE', value: '25' }));
    const productWins = await offerProduct(admin, category.id, `Stack ${mark} product wins`, '200.00');
    await discountApi(admin).create(discountDraft('PRODUCT', productWins.id, { kind: 'FLAT', value: '60.00' }));
    const categoryWins = await offerProduct(admin, category.id, `Stack ${mark} cat wins`, '200.00');
    await discountApi(admin).create(discountDraft('PRODUCT', categoryWins.id, { kind: 'PERCENTAGE', value: '10' }));
    const plain = await offerProduct(admin, category.id, `Stack ${mark} plain`, '200.00');

    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([productWins.name, categoryWins.name, plain.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳140.00', '৳150.00', '৳150.00']);
    await expect(offers.cards.locator('.badge-sale')).toHaveText(['৳60.00 OFF', '25% OFF', '25% OFF']);
    await expect(offers.cards.locator('s.price-was')).toHaveText([/৳200\.00$/, /৳200\.00$/, /৳200\.00$/]);
    const text = await offers.section.innerText();
    for (const wrong of ['৳135.00', '৳180.00', '৳90.00', '৳105.00']) expect(text).not.toContain(wrong);
    expect((await discountedProducts(api)).map((card) => [card.price.saving, card.price.discount!.targetType]))
      .toEqual([['60.00', 'PRODUCT'], ['50.00', 'CATEGORY'], ['50.00', 'CATEGORY']]);

    await openStorefront(page, `/categories/${category.id}`);
    await expect(view.card(categoryWins.name).locator('.price')).toHaveText('৳150.00');
    await expect(view.card(productWins.name).locator('.price')).toHaveText('৳140.00');
    await openStorefront(page, `/products/${categoryWins.id}`);
    await expect(view.price.first()).toHaveText('৳150.00');
    await expect(view.badge).toHaveText('25% OFF');
  });

test('E2E-18-14 R1: a Discount never brings a deactivated Product back, on any surface',
  t6(['@cross-16-18', '@cross-17-18']), async ({ actors, api, page }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const view = storefront(page);
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Gone ${mark}`);
    let shelfDiscount = await discountApi(admin).create(
      discountDraft('CATEGORY', category.id, { kind: 'PERCENTAGE', value: '20' }));
    let retired = await offerProduct(admin, category.id, `Gone ${mark} retired`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', retired.id, { kind: 'PERCENTAGE', value: '50' }));
    const kept = await offerProduct(admin, category.id, `Gone ${mark} kept`, '100.00');

    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([retired.name, kept.name]);
    await expect(offers.cards.locator('.price')).toHaveText(['৳50.00', '৳80.00']);

    retired = await updateProduct(admin, retired, { active: false });
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.nameLinks).toHaveText([kept.name]);
    await expect(offers.card(retired.name)).toHaveCount(0);

    await discountApi(admin).create(discountDraft('PRODUCT', retired.id, { kind: 'FLAT', value: '10.00' }));
    shelfDiscount = await discountApi(admin).update(shelfDiscount, { value: '30' });
    expect(shelfDiscount.value).toBe('30');
    expect((await page.reload())?.status()).toBe(200);
    await expect(offers.nameLinks).toHaveText([kept.name]);
    await expect(offers.card(kept.name).locator('.price')).toHaveText('৳70.00');
    await expect(offers.card(kept.name).locator('.badge-sale')).toHaveText('30% OFF');
    expect((await discountedProducts(api)).map((card) => card.id)).toEqual([kept.id]);

    await openStorefront(page, `/categories/${category.id}`);
    await expect(view.cards).toHaveCount(1);
    await expect(view.cardLink(retired.name)).toHaveCount(0);
    await openStorefront(page, `/products/${retired.id}`, 404);
    await expect(view.notFoundTitle).toBeVisible();
    await expectPublicNotFound(await publicApi(api).product(retired.id));
  });

test('E2E-18-15 the offers list and home HTML expose public fields only and treat names as text', t6(),
  async ({ actors, api, page, browser }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const offers = homeOffers(page);
    const category = await createCategory(admin, `Private ${mark}`);
    const risky = await offerProduct(admin, category.id, `${injection.productName} ${mark}`, '100.00');
    const discount = await discountApi(admin).create(discountDraft('PRODUCT', risky.id));

    const guard = watchForInjection(page);
    await openStorefront(page, '/');
    await expect(offers.nameLinks).toHaveText([risky.name]);
    await expect(offers.section.locator('script')).toHaveCount(0);
    await guard.assertInert();

    const read = await offersRead(api);
    const text = await read.text();
    await expectPublicJson(read);
    for (const secret of [discount.id, admin.username, '"version"', '"updatedAt"', '"updatedByUsername"', '"appliedDiscount"',
      '"effectivePrice"', '"productCount"', '"targetName"', '"active"', '"status"']) {
      expect(text, secret).not.toContain(secret);
    }

    // As in E2E-17-16: JSON keys plain or escaped inside the RSC payload; `status` only with a staff ProductStatus value.
    const staffKeys = [/\\?"version\\?"\s*:/, /updatedBy/, /\\?"status\\?"\s*:\s*\\?"(ACTIVE|INACTIVE|NEEDS_PRICE)\\?"/];
    const html = await serverHtml(browser, '/');
    expect(html.status).toBe(200);
    for (const key of staffKeys) expect(html.html, String(key)).not.toMatch(key);
    expect(html.html).not.toContain(discount.id);

    const requestId = read.headers()['x-request-id'];
    let log = '';
    await expect.poll(() => {
      log = apiLog();
      return log.split(/\r?\n/).filter((line) => line.startsWith('{')).some((line) => {
        const record = JSON.parse(line) as { requestId?: string; message?: string };
        return record.requestId === requestId && record.message === 'HTTP response status=200';
      });
    }, { message: 'the offers read has its correlated status log', timeout: 10_000 }).toBe(true);
    expect(log.includes(risky.name), 'the Product name in the API log').toBe(false);
    expect(log.includes(category.name), 'the Category name in the API log').toBe(false);
  });
