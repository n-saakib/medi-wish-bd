import { ApiActor, createCategory, expect, test, token } from './catalogSupport';
import { discountApi, discountDraft, publicPrice } from './discountSupport';
import {
  discountedProducts, offerProduct, offersPath, offersRead, resetOffers, type DiscountedProducts,
} from './homeOffersSupport';
import { expectPublicJson, publicCatalog, withoutProductId } from './storefrontSupport';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 18 T5 contract specs (E2E-18-01…04): the anonymous `GET /api/discounted-products` read through the real jar
 * and PostgreSQL. Every test starts from zero active Discounts. Test-first: they fail until the route exists.
 */
const t5 = (cross: string[] = []) => ({ tag: ['@t18', '@t18-T5', '@t18-api', ...cross] });

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try { await resetOffers(await ApiActor.open(http, 'admin')); } finally { await http.dispose(); }
});

test('E2E-18-01 the anonymous read returns an empty list, then exactly the one discounted card',
  t5(['@cross-16-18', '@cross-17-18']), async ({ actors, api }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();

    expect(await expectPublicJson(await offersRead(api))).toEqual({ items: [] });
    const category = await createCategory(admin, `Offers ${mark}`);
    const napa = await offerProduct(admin, category.id, `Offer ${mark} Napa`, '150.00', '160.00');
    await discountApi(admin).create(discountDraft('PRODUCT', napa.id, { kind: 'PERCENTAGE', value: '10' }));

    const body = await expectPublicJson<DiscountedProducts>(await offersRead(api));
    expect(body).toEqual({ items: [{ id: napa.id, name: napa.name, genericName: 'Paracetamol', saleUnit: 'Strip of 10 tablets',
      image: null, price: { sellingPrice: '150.00', mrp: '160.00', price: '135.00', saving: '15.00',
        discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' } } }] });
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items[0].price).toEqual(withoutProductId(await publicPrice(api, napa.id)));
    expect(body.items[0].price).toEqual((await publicCatalog(api).product(napa.id)).price);
    expect(body.items[0]).toEqual((await publicCatalog(api).categoryPage(category.id, 0)).items[0]);
    expect(await discountedProducts(api)).toHaveLength(1);
  });

test('E2E-18-02 the read ignores credentials and query parameters and refuses other methods', t5(),
  async ({ actors, api, playwright }) => {
    const admin = await actors('admin');
    await resetOffers(admin);
    const mark = token();
    const category = await createCategory(admin, `Caller ${mark}`);
    const napa = await offerProduct(admin, category.id, `Caller ${mark} Napa`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', napa.id, { kind: 'PERCENTAGE', value: '20' }));

    const anonymous = await expectPublicJson<DiscountedProducts>(await offersRead(api));
    expect(anonymous.items.map((item) => [item.id, item.price.price])).toEqual([[napa.id, '80.00']]);
    const customer = await actors('customer');
    for (const headers of [await admin.authorization(), { Authorization: 'Bearer invalid' }, await customer.authorization()]) {
      expect(await expectPublicJson(await offersRead(api, '', headers))).toEqual(anonymous);
    }
    for (const suffix of ['?page=3', '?size=50', '?limit=100', '?status=ENDED', '?page=0&page=1',
      '?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E', `?${'x'.repeat(2000)}=1`]) {
      expect(await expectPublicJson(await offersRead(api, suffix)), suffix.slice(0, 40)).toEqual(anonymous);
    }
    // Other methods behave exactly as on an existing public read: same status, error code and cookie names, each from a
    // fresh cookie-less context. A CSRF token cookie may follow that behavior; a session or refresh cookie never does.
    const answer = async (path: string, method: string) => {
      const http = await playwright.request.newContext({ baseURL: apiUrl });
      try {
        const response = await http.fetch(path, method === 'DELETE' ? { method } : { method, data: {} });
        const text = await response.text();
        let code: unknown = null;
        try { code = (JSON.parse(text) as { code?: unknown }).code ?? null; } catch { /* not JSON */ }
        const cookies = response.headersArray().filter(({ name }) => name.toLowerCase() === 'set-cookie')
          .map(({ value }) => value.split('=')[0]).sort();
        return { text, facts: { status: response.status(), code, cookies } };
      } finally {
        await http.dispose();
      }
    };
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const refused = await answer(offersPath, method);
      const reference = await answer('/api/categories', method);
      expect(refused.facts, `${method} ${offersPath} as on /api/categories`).toEqual(reference.facts);
      expect(refused.facts.status, method).not.toBe(200);
      expect(refused.text).not.toContain(napa.name);
      expect(refused.facts.cookies.filter((name) => /^(MW_REFRESH|JSESSIONID)$/i.test(name)), method).toEqual([]);
    }
    expect(await expectPublicJson(await offersRead(api))).toEqual(anonymous);
  });

test('E2E-18-03 order is by exact saving share, then name without case', t5(['@cross-16-18']), async ({ actors, api }) => {
  const admin = await actors('admin');
  await resetOffers(admin);
  const mark = token();
  const category = await createCategory(admin, `Tie ${mark}`);
  const offer = async (name: string, sellingPrice: string, kind: 'PERCENTAGE' | 'FLAT', value: string) => {
    const product = await offerProduct(admin, category.id, `Tie ${mark} ${name}`, sellingPrice);
    await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind, value }));
    return product;
  };
  // Created in an order unlike the expected one (no creation-order or byte-order tie-break can pass).
  const upper = await offer('Ac', '120.00', 'FLAT', '30.00');
  const lower = await offer('ab', '80.00', 'PERCENTAGE', '25');
  const pct = await offer('aa pct', '100.00', 'PERCENTAGE', '33');
  const round = await offer('zy round', '9.99', 'PERCENTAGE', '33');
  const third = await offer('zz third', '30.00', 'FLAT', '10.00');

  const items = await discountedProducts(api);
  expect(items.map((card) => card.id)).toEqual([third.id, round.id, pct.id, lower.id, upper.id]);
  expect(items.map((card) => [card.price.price, card.price.saving])).toEqual(
    [['20.00', '10.00'], ['6.69', '3.30'], ['67.00', '33.00'], ['60.00', '20.00'], ['90.00', '30.00']]);
});

test('E2E-18-04 overlapping reads during a change each return a valid list', t5(), async ({ actors, api }) => {
  const admin = await actors('admin');
  await resetOffers(admin);
  const mark = token();
  const category = await createCategory(admin, `Burst ${mark}`);
  const first = await offerProduct(admin, category.id, `Burst ${mark} first`, '100.00');
  const firstDiscount = await discountApi(admin).create(discountDraft('PRODUCT', first.id, { value: '50' }));
  const second = await offerProduct(admin, category.id, `Burst ${mark} second`, '100.00');
  await discountApi(admin).create(discountDraft('PRODUCT', second.id, { value: '20' }));

  expect((await discountedProducts(api)).map((card) => card.id)).toEqual([first.id, second.id]);
  const [lists] = await Promise.all([
    Promise.all(Array.from({ length: 8 }, () => discountedProducts(api))),
    discountApi(admin).end(firstDiscount),
  ]);
  for (const list of lists) expect([[first.id, second.id], [second.id]]).toContainEqual(list.map((card) => card.id));
  expect((await discountedProducts(api)).map((card) => card.id)).toEqual([second.id]);
});
