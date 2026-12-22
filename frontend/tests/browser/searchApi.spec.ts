import type { APIRequestContext } from '@playwright/test';
import { ApiActor, createCategory, expect, test, token, updateCategory, type Category, type Product } from './catalogSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft, publicPrice } from './discountSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import { expectSearchRejected, searchApi, searchRoute, seedSearchProduct, word } from './searchSupport';
import { publicCatalog, staffOnlyFields } from './storefrontSupport';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 19 contract specs through the real jar and PostgreSQL. Field, tier, filter, sort, paging, cap, wildcard, CSRF,
 * CORS and method cases are proven once in the backend `PublicSearchIT`; these keep only what crosses the browser
 * harness: the response shape against the category page, the same body for every caller, no substitution, a Discount
 * and an inactive category from earlier stories, and one bounded rejection. Every query is a `word()`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t19', '@t19-T5', '@t19-api', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

/** Explicit brand, generic and manufacturer that no query of these tests can match. */
function neutral(): Record<string, string> {
  return { brandName: `Brand ${word()}`, genericName: `Salt ${word()}`, manufacturer: `Maker ${word()}` };
}

test.describe('E2E-19-01 response contract', () => {
  let http: APIRequestContext;
  let admin: ApiActor;
  let category: Category;
  let w: string;
  let a: Product;
  let b: Product;

  test.beforeAll(async ({ playwright }) => {
    await waitUntilAwayFromDhakaMidnight();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    admin = await ApiActor.open(http, 'admin');
    w = word();
    category = await createCategory(admin, `Contract ${token()}`);
    a = await seedSearchProduct(admin, category.id, { name: `${w} one`, ...neutral() }, '120.00', '150.00');
    expect((await uploadImage(http, admin, a.id, validPng())).status(), 'image upload').toBe(201);
    await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
    b = await seedSearchProduct(admin, category.id, { name: `${w} two`, ...neutral() }, '80.00');
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-01 the page has the exact shape, public cards equal to the category page and no echo', t5(),
    async ({ api }) => {
      const search = searchApi(api);
      const response = await search.raw({ q: w });
      const body = await search.search({ q: w });
      expect(body.totalItems).toBe(2);
      expect(body.items.map((item) => item.name)).toEqual([a.name, b.name]);
      const [first, second] = body.items;
      expect(first.image).not.toBeNull();
      expect(second.image).toBeNull();
      expect(first.price).toEqual({
        sellingPrice: '120.00', mrp: '150.00', price: '108.00', saving: '12.00',
        discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' },
      });
      const listed = await publicCatalog(api).categoryPage(category.id);
      for (const item of body.items) expect(item).toEqual(listed.items.find((card) => card.id === item.id));

      const text = await response.text();
      // `kind` is a legitimate public discount key, so it is checked structurally below instead of by text.
      for (const field of staffOnlyFields.filter((f) => f !== 'kind')) {
        expect(text.includes(`"${field}":`), `no staff field ${field}`).toBe(false);
      }
      for (const item of body.items) {
        expect(Object.keys(item), 'no staff field kind on a card').not.toContain('kind');
        expect(Object.keys(item.price), 'no staff field kind on a price').not.toContain('kind');
      }
      const withoutNames = text.split(a.name).join('').split(b.name).join('');
      expect(withoutNames.includes(w), 'the query is never echoed').toBe(false);
    });

  test('E2E-19-01 anonymous, Admin, invalid bearer and Customer callers get the same body', t5('@cross-03-19'),
    async ({ api, actors }) => {
      const search = searchApi(api);
      const customer = await actors('customer');
      const responses = [
        await search.raw({ q: w }),
        await search.raw({ q: w }, await admin.authorization()),
        await search.raw({ q: w }, { Authorization: 'Bearer invalid' }),
        await search.raw({ q: w }, await customer.authorization()),
      ];
      const bodies: unknown[] = [];
      for (const response of responses) {
        expect(response.status()).toBe(200);
        expect(response.headers()['set-cookie'], 'no caller gets a cookie').toBeUndefined();
        bodies.push(await response.json());
      }
      for (const body of bodies.slice(1)) expect(body).toEqual(bodies[0]);
    });
});

test('E2E-19-03 a brand query never offers another brand with the same generic name', t5(), async ({ actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Brands ${token()}`);
  const [brandOne, brandTwo, generic] = [word(), word(), word()];
  const a = await seedSearchProduct(admin, category.id,
    { name: word(), brandName: brandOne, genericName: generic, manufacturer: `Maker ${word()}` });
  const b = await seedSearchProduct(admin, category.id,
    { name: word(), brandName: brandTwo, genericName: generic, manufacturer: `Maker ${word()}` });
  const search = searchApi(api);
  expect(await search.ids({ q: brandOne })).toEqual([a.id]);
  expect((await search.ids({ q: generic })).sort()).toEqual([a.id, b.id].sort());
});

test('E2E-19-05 a Discount moves a Product in an inactive category across a price edge on the next search',
  t5('@cross-16-19', '@cross-17-19'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const w = word();
    let category = await createCategory(admin, `Retired ${token()}`);
    const product = await seedSearchProduct(admin, category.id, { name: `${w} h`, ...neutral() }, '510.00');
    category = await updateCategory(admin, category, { active: false });
    const search = searchApi(api);
    const inBucket = (price: 'OVER_500' | 'FROM_100_TO_500') => search.ids({ q: w, categoryId: category.id, price });
    expect(await search.ids({ q: w }), 'a Product of an inactive category is still found').toEqual([product.id]);
    expect(await inBucket('OVER_500')).toEqual([product.id]);
    expect(await inBucket('FROM_100_TO_500')).toEqual([]);

    await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind: 'FLAT', value: '20.00' }));
    const middle = await search.search({ q: w, categoryId: category.id, price: 'FROM_100_TO_500' });
    expect(middle.items.map((item) => item.id)).toEqual([product.id]);
    expect(middle.items[0].price.price).toBe('490.00');
    expect(await inBucket('OVER_500')).toEqual([]);
    expect((await publicPrice(api, product.id)).price).toBe('490.00');
  });

test('E2E-19-07 malformed bodies and wrong types are rejected without echo', t5('@security'), async ({ api }) => {
  const search = searchApi(api);
  const control = word();
  await search.search({ q: control });
  const m = word();
  const bodies: unknown[] = [
    `{"q":"${m}`, [], `"${m}"`, {}, { q: null }, { q: 5 }, { q: m, page: 'x' }, { q: m, page: 1.5 },
    { q: m, price: `CHEAP_${m}` }, { q: m, sort: `NAME_${m}` }, { q: m, categoryId: `not-a-uuid-${m}` },
    { q: m, categoryId: 5 }, { q: `${m}\u0000` }, { q: `${m}\n${m}` }, { q: `${m}\t${m}` }, { q: m.repeat(1700) },
  ];
  for (const body of bodies) await expectSearchRejected(await search.raw(body), [m]);
  const plainText = await api.fetch(searchRoute, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, data: JSON.stringify({ q: control }),
  });
  expect(plainText.status()).not.toBe(200);
});
