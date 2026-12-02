import type { APIRequestContext } from '@playwright/test';
import {
  ApiActor, createCategory, expect, test, token, updateCategory, type Category, type Product,
} from './catalogSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft, publicPrice } from './discountSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  expectSearchRejected, searchApi, searchRoute, seedSearchProduct, typo, word, type PriceBucket, type SearchSort,
} from './searchSupport';
import { paisa, publicCatalog, publicOrder, seedCategory, staffOnlyFields, unknownId } from './storefrontSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 19 T5 contract specs (E2E-19-01…07): `POST /api/products/search` through the real jar and PostgreSQL. Every
 * query is a `word()` or carries a category this test created (E2E plan §2). Test-first: the route is not public yet,
 * so each test fails on its first search with 401 after its fixtures were created.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t19', '@t19-T5', '@t19-api', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

/** Explicit brand, generic and manufacturer that no query of these tests can match. */
function neutral(): Record<string, string> {
  return { brandName: `Brand ${word()}`, genericName: `Salt ${word()}`, manufacturer: `Maker ${word()}` };
}

function sortedIds(products: { id: string }[]): string[] {
  return products.map((product) => product.id).sort();
}

test.describe('E2E-19-01 response contract', () => {
  let http: APIRequestContext;
  let admin: ApiActor;
  let category: Category;
  let w: string;
  let a: Product;
  let b: Product;

  test.beforeAll(async ({ playwright }) => {
    assertAwayFromDhakaMidnight();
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

      const minimal = await (await search.raw({ q: w })).json();
      const explicit = await (await search.raw({ q: w, categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 })).json();
      expect(explicit).toEqual(minimal);
    });

  test('E2E-19-01 needs no CSRF token and allows the frontend origin by CORS', t5(), async ({ api }) => {
    const search = searchApi(api);
    await search.search({ q: w });
    const plain = await search.raw({ q: w });
    expect(plain.status()).toBe(200);

    const preflight = await api.fetch(searchRoute, {
      method: 'OPTIONS',
      headers: { Origin: frontendUrl, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
    expect([200, 204]).toContain(preflight.status());
    expect(preflight.headers()['access-control-allow-origin']).toBe(frontendUrl);
    expect(preflight.headers()['access-control-allow-methods'] ?? '').toContain('POST');

    const fromFrontend = await search.raw({ q: w }, { Origin: frontendUrl });
    expect(fromFrontend.status()).toBe(200);
    expect(fromFrontend.headers()['access-control-allow-origin']).toBe(frontendUrl);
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

test.describe('E2E-19-02 searched fields', () => {
  let http: APIRequestContext;
  let words: Record<'n' | 'b' | 'g' | 'm' | 'd' | 'f' | 's' | 'c', string>;
  let p: Product;
  let q: Product;

  test.beforeAll(async ({ playwright }) => {
    http = await playwright.request.newContext({ baseURL: apiUrl });
    const admin = await ApiActor.open(http, 'admin');
    words = { n: word(), b: word(), g: word(), m: word(), d: word(), f: word(), s: word(), c: word() };
    const category = await createCategory(admin, `Shelf ${words.c}`);
    p = await seedSearchProduct(admin, category.id, {
      name: `Aa ${words.n} forte`, brandName: words.b, genericName: words.g, manufacturer: words.m,
      description: `Line one ${words.d} line two`, dosageForm: `Tablet ${words.f}`, saleUnit: `Box ${words.s}`,
    });
    q = await seedSearchProduct(admin, category.id, { name: `${words.n} first`, ...neutral() });
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-02 name, brand, generic, manufacturer and description find the Product', t5('@cross-14-19'),
    async ({ api }) => {
      const search = searchApi(api);
      expect(await search.ids({ q: words.n })).toEqual([q.id, p.id]);
      expect((await search.ids({ q: words.n.slice(2, 8) })).sort()).toEqual(sortedIds([p, q]));
      for (const field of [words.b, words.g, words.m, words.d]) expect(await search.ids({ q: field })).toEqual([p.id]);
      expect(await search.ids({ q: `  ${words.b.toUpperCase()}  ` })).toEqual([p.id]);
    });

  test('E2E-19-02 dosage form, Sale Unit and category name are not searched', t5('@cross-14-19'), async ({ api }) => {
    const search = searchApi(api);
    expect(await search.ids({ q: words.n })).toContain(p.id);
    for (const field of [words.f, words.s, words.c]) {
      const body = await search.search({ q: field });
      expect(body.totalItems).toBe(0);
      expect(body.items).toEqual([]);
    }
  });
});

test.describe('E2E-19-03 typo, partial, short queries and no substitution', () => {
  test('E2E-19-03 one wrong letter and a partial word still find the Product', t5(), async ({ actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Typo ${token()}`);
    const w = word();
    const product = await seedSearchProduct(admin, category.id, { name: `${w} 500`, ...neutral() });
    const search = searchApi(api);
    expect(await search.ids({ q: typo(w) })).toContain(product.id);
    expect(await search.ids({ q: w.slice(0, 5) })).toContain(product.id);
    expect((await search.search({ q: word() })).items).toEqual([]);
  });

  test('E2E-19-03 two letters match names only, three add descriptions, and neither matches typos', t5(),
    async ({ actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Short ${token()}`);
      const named = await seedSearchProduct(admin, category.id, { name: `Qz${word()}`, ...neutral() });
      const described = await seedSearchProduct(admin, category.id,
        { name: word(), description: 'qz note qzq', ...neutral() });
      const search = searchApi(api);
      expect(await search.ids({ q: 'qz', categoryId: category.id })).toEqual([named.id]);
      expect(await search.ids({ q: 'qzq', categoryId: category.id })).toEqual([described.id]);
      expect(await search.ids({ q: 'qzx', categoryId: category.id })).toEqual([]);
    });

  test('E2E-19-03 a brand query never offers another brand with the same generic name', t5(),
    async ({ actors, api }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Brands ${token()}`);
      const [brandOne, brandTwo, generic] = [word(), word(), word()];
      const a = await seedSearchProduct(admin, category.id,
        { name: word(), brandName: brandOne, genericName: generic, manufacturer: `Maker ${word()}` });
      const b = await seedSearchProduct(admin, category.id,
        { name: word(), brandName: brandTwo, genericName: generic, manufacturer: `Maker ${word()}` });
      const search = searchApi(api);
      expect(await search.ids({ q: brandOne })).toEqual([a.id]);
      expect((await search.ids({ q: generic })).sort()).toEqual(sortedIds([a, b]));
    });
});

test.describe('E2E-19-04 best-match order', () => {
  let http: APIRequestContext;
  let w: string;
  let expected: string[];

  test.beforeAll(async ({ playwright }) => {
    http = await playwright.request.newContext({ baseURL: apiUrl });
    const admin = await ApiActor.open(http, 'admin');
    w = word();
    const category = await createCategory(admin, `Order ${token()}`);
    const seed = (fields: Record<string, unknown>) => seedSearchProduct(admin, category.id, { ...neutral(), ...fields });
    const p1 = await seed({ name: `${w} alpha` });
    const p2 = await seed({ name: `${w} alpha` });
    const p3 = await seed({ name: `${w} beta` });
    const p4 = await seed({ name: `Kb ${word()}`, brandName: w });
    const p5 = await seed({ name: `Kc ${word()}`, genericName: `Salt ${w}` });
    const p6 = await seed({ name: `Mid ${w} gamma` });
    const p7 = await seed({ name: `Na ${word()}`, manufacturer: `${w} Labs` });
    const p8 = await seed({ name: `Nb ${word()}`, description: `About ${w}.` });
    const p9 = await seed({ name: `${typo(w)} delta` });
    expected = [...sortedIds([p1, p2]), ...[p3, p4, p5, p6, p7, p8, p9].map((product) => product.id)];
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-04 name prefix, then name/brand/generic contains, then manufacturer/description, then typo', t5(),
    async ({ api }) => {
      const body = await searchApi(api).search({ q: w });
      expect(body.items.map((item) => item.id)).toEqual(expected);
      expect(body.totalItems).toBe(9);
    });

  test('E2E-19-04 the order repeats and ignores letter case', t5(), async ({ api }) => {
    const search = searchApi(api);
    for (let call = 0; call < 3; call += 1) expect(await search.ids({ q: w })).toEqual(expected);
    expect(await search.ids({ q: w.toUpperCase() })).toEqual(expected);
  });
});

test.describe('E2E-19-05 filters and price sorts', () => {
  let http: APIRequestContext;
  let admin: ApiActor;
  let w: string;
  let c: Category;
  let d: Category;
  let byKey: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g', Product>;
  const extraIds: string[] = [];

  test.beforeAll(async ({ playwright }) => {
    assertAwayFromDhakaMidnight();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    admin = await ApiActor.open(http, 'admin');
    w = word();
    c = await createCategory(admin, `Buckets ${token()}`);
    d = await createCategory(admin, `Retired ${token()}`);
    const seed = (key: string, categoryId: string, price: string) =>
      seedSearchProduct(admin, categoryId, { name: `${w} ${key}`, ...neutral() }, price);
    byKey = {
      a: await seed('a', c.id, '99.99'),
      b: await seed('b', c.id, '100.00'),
      c: await seed('c', c.id, '500.00'),
      d: await seed('d', c.id, '500.01'),
      e: await seed('e', c.id, '104.00'),
      f: await seed('f', c.id, '520.00'),
      g: await seed('g', d.id, '300.00'),
    };
    const discounts = discountApi(admin);
    await discounts.create(discountDraft('PRODUCT', byKey.e.id, { kind: 'FLAT', value: '5.00' }));
    await discounts.create(discountDraft('PRODUCT', byKey.f.id, { kind: 'PERCENTAGE', value: '10' }));
    d = await updateCategory(admin, d, { active: false });
  });
  test.afterAll(async () => { await http?.dispose(); });

  const idsOf = (...keys: (keyof typeof byKey)[]) => keys.map((key) => byKey[key].id);
  const inC = (price: PriceBucket, sort?: SearchSort) => ({ q: w, categoryId: c.id, price, ...(sort ? { sort } : {}) });
  const withoutExtras = (ids: string[]) => ids.filter((id) => !extraIds.includes(id));

  test('E2E-19-05 the category filter narrows, an unknown category is empty and an inactive one is still found',
    t5('@cross-16-19', '@cross-17-19'), async ({ api }) => {
      const search = searchApi(api);
      expect(withoutExtras(await search.ids({ q: w })).sort()).toEqual(idsOf('a', 'b', 'c', 'd', 'e', 'f', 'g').sort());
      const filtered = withoutExtras(await search.ids({ q: w, categoryId: c.id }));
      expect([...filtered].sort()).toEqual(idsOf('a', 'b', 'c', 'd', 'e', 'f').sort());
      const unknown = await search.search({ q: w, categoryId: unknownId() });
      expect(unknown.items).toEqual([]);
      expect(unknown.totalItems).toBe(0);
      expect(await search.ids({ q: w, categoryId: c.id.toUpperCase() })).toEqual(await search.ids({ q: w, categoryId: c.id }));
    });

  test('E2E-19-05 price buckets use the current price at every edge', t5('@cross-16-19', '@cross-17-19'),
    async ({ api }) => {
      const search = searchApi(api);
      const bucket = async (price: PriceBucket) => withoutExtras(await search.ids(inC(price))).sort();
      expect(await bucket('UNDER_100')).toEqual(idsOf('a', 'e').sort());
      expect(await bucket('FROM_100_TO_500')).toEqual(idsOf('b', 'c', 'f').sort());
      expect(await bucket('OVER_500')).toEqual(idsOf('d').sort());
      expect(await bucket('ANY')).toEqual(idsOf('a', 'b', 'c', 'd', 'e', 'f').sort());
    });

  test('E2E-19-05 price sorts order by the current price', t5('@cross-16-19', '@cross-17-19'), async ({ api }) => {
    const search = searchApi(api);
    const ascending = await search.search(inC('ANY', 'PRICE_ASC'));
    expect(withoutExtras(ascending.items.map((item) => item.id))).toEqual(idsOf('e', 'a', 'b', 'f', 'c', 'd'));
    const prices = ascending.items.map((item) => paisa(item.price.price));
    for (let index = 1; index < prices.length; index += 1) expect(prices[index] >= prices[index - 1]).toBe(true);
    expect(withoutExtras(await search.ids(inC('ANY', 'PRICE_DESC')))).toEqual(idsOf('d', 'c', 'f', 'b', 'a', 'e'));
    expect(withoutExtras(await search.ids(inC('FROM_100_TO_500', 'PRICE_ASC')))).toEqual(idsOf('b', 'f', 'c'));
  });

  test('E2E-19-05 a Discount moves a Product across a price edge on the next search',
    t5('@cross-16-19', '@cross-17-19'), async ({ api }) => {
      const search = searchApi(api);
      const h = await seedSearchProduct(admin, c.id, { name: `${w} h`, ...neutral() }, '510.00');
      extraIds.push(h.id);
      expect(await search.ids(inC('OVER_500'))).toContain(h.id);
      expect(await search.ids(inC('FROM_100_TO_500'))).not.toContain(h.id);
      await discountApi(admin).create(discountDraft('PRODUCT', h.id, { kind: 'FLAT', value: '20.00' }));
      const middle = await search.search(inC('FROM_100_TO_500'));
      const card = middle.items.find((item) => item.id === h.id);
      expect(card, 'the discounted Product is in the middle bucket').toBeDefined();
      expect(card!.price.price).toBe('490.00');
      expect(await search.ids(inC('OVER_500'))).not.toContain(h.id);
      expect((await publicPrice(api, h.id)).price).toBe(card!.price.price);
    });
});

test.describe('E2E-19-06 pagination and caps', () => {
  let http: APIRequestContext;
  let w: string;
  let seeded: Product[];

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    http = await playwright.request.newContext({ baseURL: apiUrl });
    w = word();
    seeded = (await seedCategory(await ApiActor.open(http, 'admin'), 30, { prefix: w })).products;
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-19-06 30 matches give 24 then 6, and later pages are empty with the true total', t5(), async ({ api }) => {
    const search = searchApi(api);
    const first = await search.search({ q: w });
    expect(first.items).toHaveLength(24);
    expect(first.totalItems).toBe(30);
    const second = await search.search({ q: w, page: 1 });
    expect(second.items).toHaveLength(6);
    expect(second.totalItems).toBe(30);
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(publicOrder(seeded).map((item) => item.id));
    for (const page of [2, 9]) {
      const past = await search.search({ q: w, page });
      expect(past.items).toEqual([]);
      expect(past.totalItems).toBe(30);
    }
  });

  test('E2E-19-06 page and query length caps are rejected; exactly 100 letters is accepted', t5(), async ({ api }) => {
    const search = searchApi(api);
    await search.search({ q: w });
    const hundred = Array.from({ length: 10 }, word).join('');
    for (const body of [
      { q: w, page: 10 }, { q: w, page: -1 }, { q: w[0] }, { q: '' }, { q: '   ' }, { q: ` ${w[0]} ` }, { q: `${hundred}a` },
    ]) await expectSearchRejected(await search.raw(body));
    const longest = await search.search({ q: hundred });
    expect(longest.items).toEqual([]);
  });
});

test.describe('E2E-19-07 bad input', () => {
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

  test('E2E-19-07 LIKE wildcards and backslashes match only themselves', t5('@security'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Wild ${token()}`);
    const fields = { brandName: 'Wild', genericName: 'Wildcard salt', manufacturer: 'Wild Labs' };
    const named: Record<string, Product> = {};
    for (const name of ['a%b', 'a_b', 'a\\b', 'axb']) {
      named[name] = await seedSearchProduct(admin, category.id, { name, ...fields });
    }
    const search = searchApi(api);
    const ids = (q: string) => search.ids({ q, categoryId: category.id });
    expect(await ids('a%b')).toEqual([named['a%b'].id]);
    expect(await ids('a_b')).toEqual([named.a_b.id]);
    expect(await ids('a\\b')).toEqual([named['a\\b'].id]);
    expect(await ids('%%')).toEqual([]);
    expect(await ids('__')).toEqual([]);
  });

  test('E2E-19-07 GET, PUT, DELETE and PATCH never return results', t5('@security'), async ({ api }) => {
    const search = searchApi(api);
    const w = word();
    await search.search({ q: w });
    const data = JSON.stringify({ q: w });
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const response = method === 'GET'
        ? await api.fetch(searchRoute, { method })
        : await api.fetch(searchRoute, { method, headers: { 'Content-Type': 'application/json' }, data });
      expect(response.status(), `${method} is not a search`).not.toBe(200);
      const text = await response.text();
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { body = null; }
      const hasItems = body !== null && typeof body === 'object' && 'items' in body;
      expect(hasItems, `${method} returns no items`).toBe(false);
    }
  });
});
