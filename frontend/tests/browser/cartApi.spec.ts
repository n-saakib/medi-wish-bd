import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { ApiActor, createCategory, expect, expectApiError, test, token, type Category, type Product } from './catalogSupport';
import {
  bodyLimitBytes, cartApi, cartRoute, deactivateProduct, expectCartQuote, expectCartRejected, maxLines, paddedJson,
  seedCartProduct, unknownLines, type QuoteRequestLine,
} from './cartSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft, publicPrice } from './discountSupport';
import { validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import { word } from './searchSupport';
import { publicCatalog, staffOnlyFields } from './storefrontSupport';
import { apiUrl, frontendUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 23 E2E-23-05: the `POST /api/cart/quote` contract through the real jar and PostgreSQL (plan §4.1–4.2, E4,
 * E14, V5). Statement counts, Jackson duplicate keys, deep nesting, logs and the database outage are proven in the
 * backend ITs. Written test-first: until T4 adds the route and its CSRF exemption, every POST answers 403 from the CSRF
 * filter, so each test fails on its first status assertion (a GET already answers 401, so the method test starts with
 * a successful POST).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t23', '@t23-T5', '@t23-api', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

test.describe('E2E-23-05 quote contract', () => {
  let http: APIRequestContext;
  let admin: ApiActor;
  let category: Category;
  let discounted: Product;
  let plain: Product;
  let gone: Product;

  test.beforeAll(async ({ playwright }) => {
    await waitUntilAwayFromDhakaMidnight();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    admin = await ApiActor.open(http, 'admin');
    category = await createCategory(admin, `Quote ${token()}`);
    discounted = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
    expect((await uploadImage(http, admin, discounted.id, validPng(), { altText: 'Front of the strip' })).status(),
      'image upload').toBe(201);
    await discountApi(admin).create(discountDraft('PRODUCT', discounted.id, { kind: 'PERCENTAGE', value: '10' }));
    plain = await seedCartProduct(admin, category.id, `${word()} Glucosense`, '135.00', null,
      { saleUnit: 'Box of 50 strips' });
    gone = await seedCartProduct(admin, category.id, `${word()} retired`, '20.00');
    await deactivateProduct(admin, gone.id);
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-23-05 a quote has the exact shape, prices equal to the public card and price, and explicit nulls', t5(),
    async ({ api }) => {
      const unknown = randomUUID();
      const lines: QuoteRequestLine[] = [
        { productId: discounted.id.toUpperCase(), quantity: 1 },
        { productId: plain.id, quantity: 3 },
        { productId: gone.id, quantity: 2 },
        { productId: unknown, quantity: 1 },
      ];
      const response = await cartApi(api).raw({ lines });
      const quote = await cartApi(api).quote(lines);
      expectCartQuote(quote, lines);
      expect(quote.pricedOn).toBe(dhakaToday());
      expect(quote.lines.map((line) => line.productId), 'ids echoed in lower case, in request order')
        .toEqual([discounted.id, plain.id, gone.id, unknown]);
      expect(quote.lines.map((line) => line.status)).toEqual(['AVAILABLE', 'AVAILABLE', 'UNAVAILABLE', 'UNAVAILABLE']);
      const [first, second, third, fourth] = quote.lines;
      expect(first.price).toEqual({
        sellingPrice: '30.00', mrp: '45.00', price: '27.00', saving: '3.00',
        discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' },
      });
      expect([first.lineTotal, first.lineSaving]).toEqual(['27.00', '3.00']);
      expect(second.price).toEqual({ sellingPrice: '135.00', mrp: null, price: '135.00', saving: '0.00', discount: null });
      expect([second.lineTotal, second.lineSaving]).toEqual(['405.00', '0.00']);
      expect(second.product!.saleUnit, 'the Sale Unit is not converted').toBe('Box of 50 strips');
      expect(second.product!.image).toBeNull();
      expect(first.product!.image).not.toBeNull();
      expect(first.product!.image!.altText).toBe('Front of the strip');
      expect(third, 'a deactivated Product').toEqual({
        productId: gone.id, quantity: 2, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
      });
      expect(fourth, 'an unknown id looks the same').toEqual({
        productId: unknown, quantity: 1, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
      });
      expect(quote.summary).toEqual({ items: '432.00', saving: '3.00', availableLines: 2, unavailableLines: 2 });

      const listed = await publicCatalog(api).categoryPage(category.id);
      for (const line of [first, second]) {
        const card = listed.items.find((item) => item.id === line.productId)!;
        expect(line.product, 'the cart product equals the public card without its id').toEqual({
          name: card.name, genericName: card.genericName, saleUnit: card.saleUnit, image: card.image,
        });
        expect(line.price, 'the line price equals the card price').toEqual(card.price);
        const current = await publicPrice(api, line.productId);
        expect(line.price!.price).toBe(current.price);
        expect(line.price!.saving).toBe(current.saving);
      }

      const text = await response.text();
      // `status` and `kind` are legitimate quote keys, so they are checked structurally by `expectCartQuote`.
      for (const field of staffOnlyFields.filter((f) => f !== 'kind' && f !== 'status')) {
        expect(text.includes(`"${field}":`), `no staff field ${field}`).toBe(false);
      }
      expect(text.includes('"id":'), 'the cart product carries no id').toBe(false);
      expect(text.includes('seenPrice'), 'no stored-cart field').toBe(false);
    });

  test('E2E-23-05 an empty cart quotes to an empty summary', t5(), async ({ api }) => {
    const quote = await cartApi(api).quote([]);
    expect(quote).toEqual({
      lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 }, pricedOn: dhakaToday(),
    });
  });

  test('E2E-23-05 anonymous, Admin, invalid bearer and Customer callers get the same body', t5('@cross-03-23', '@security'),
    async ({ api, actors }) => {
      const quote = cartApi(api);
      const customer = await actors('customer');
      const body = { lines: [{ productId: discounted.id, quantity: 2 }, { productId: plain.id, quantity: 1 }] };
      const responses = [
        await quote.raw(body),
        await quote.raw(body, await admin.authorization()),
        await quote.raw(body, { Authorization: 'Bearer invalid' }),
        await quote.raw(body, await customer.authorization()),
      ];
      const bodies: unknown[] = [];
      for (const response of responses) {
        expect(response.status(), 'every caller is answered as anonymous').toBe(200);
        expect(response.headers()['set-cookie'], 'no caller gets a cookie').toBeUndefined();
        expect(response.headers()['www-authenticate']).toBeUndefined();
        bodies.push(await response.json());
      }
      for (const other of bodies.slice(1)) expect(other).toEqual(bodies[0]);
    });

  test('E2E-23-05 client prices, bad quantities, too many lines and duplicates are rejected without echo',
    t5('@security'), async ({ api }) => {
      const quote = cartApi(api);
      const id = plain.id;
      const m = word();
      const line = (fields: Record<string, unknown>) => ({ lines: [{ productId: id, quantity: 1, ...fields }] });
      const bodies: unknown[] = [
        `{"lines":[{"productId":"${id}","quantity":1}`, '', '[]', `"${m}"`, {}, { lines: null }, { lines: {} },
        { lines: [null] }, { lines: [`${m}`] }, { lines: [], [m]: 1 },
        line({ price: `0.01${m}` }), line({ price: '0.01' }), line({ seenPrice: '0.01' }), line({ [m]: 1 }),
        { lines: [{ productId: null, quantity: 1 }] }, { lines: [{ productId: 5, quantity: 1 }] },
        { lines: [{ productId: `not-a-uuid-${m}`, quantity: 1 }] }, { lines: [{ quantity: 1 }] },
        { lines: [{ productId: id }] }, { lines: [{ productId: id, quantity: null }] },
        { lines: [{ productId: id, quantity: '1' }] }, { lines: [{ productId: id, quantity: true }] },
        { lines: [{ productId: id, quantity: 0 }] }, { lines: [{ productId: id, quantity: -1 }] },
        { lines: [{ productId: id, quantity: 100 }] }, { lines: [{ productId: id, quantity: 1.5 }] },
        `{"lines":[{"productId":"${id}","quantity":2.0}]}`, `{"lines":[{"productId":"${id}","quantity":99.0}]}`,
        `{"lines":[{"productId":"${id}","quantity":1e2}]}`, `{"lines":[{"productId":"${id}","quantity":2147483648}]}`,
        `{"lines":[{"productId":"${id}","quantity":4294967297}]}`,
        `{"lines":[{"productId":"${id}","quantity":99999999999999999999}]}`,
        { lines: unknownLines(maxLines + 1) },
        { lines: [{ productId: id, quantity: 1 }, { productId: id, quantity: 2 }] },
        { lines: [{ productId: id, quantity: 1 }, { productId: id.toUpperCase(), quantity: 1 }] },
      ];
      for (const [index, body] of bodies.entries()) {
        await test.step(`rejected body ${index}`, async () => {
          await expectCartRejected(await quote.raw(body), [m]);
        });
      }
    });

  test('E2E-23-05 a 50-line body is read and the same body padded past 16 KiB is refused', t5('@security'),
    async ({ api }) => {
      const quote = cartApi(api);
      const lines = unknownLines(maxLines);
      const accepted = await quote.quote(lines);
      expect(accepted.summary).toEqual({ items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 50 });
      expect((await quote.raw(paddedJson({ lines }, bodyLimitBytes))).status(), 'exactly 16 KiB is read').toBe(200);
      await expectCartRejected(await quote.raw(paddedJson({ lines }, bodyLimitBytes + 1)));
    });

  test('E2E-23-05 a non-JSON content type answers 415 INVALID_REQUEST', t5('@security'), async ({ api }) => {
    const data = JSON.stringify({ lines: [{ productId: plain.id, quantity: 1 }] });
    await cartApi(api).quote([{ productId: plain.id, quantity: 1 }]);
    const plainText = await api.fetch(cartRoute, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, data });
    await expectCartRejected(plainText, [], 415);
  });

  test('E2E-23-05 only POST is open: GET/HEAD need authentication and PUT/DELETE/PATCH meet the CSRF filter',
    t5('@security'), async ({ api, playwright }) => {
      const body = { lines: [{ productId: plain.id, quantity: 1 }] };
      const posted = await cartApi(api).raw(body);
      expect(posted.status(), 'POST is anonymous and CSRF-exempt').toBe(200);
      expect(posted.headers()['cache-control']).toBe('no-store');
      expect(posted.headers()['x-request-id']).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(posted.headers()['set-cookie']).toBeUndefined();

      const preflight = await api.fetch(cartRoute, { method: 'OPTIONS', headers: {
        Origin: frontendUrl, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
      expect(preflight.status(), 'CORS preflight from the site origin').toBeLessThan(300);
      expect(preflight.headers()['access-control-allow-origin']).toBe(frontendUrl);
      expect((preflight.headers()['access-control-allow-methods'] ?? '').split(/\s*,\s*/)).toContain('POST');

      for (const method of ['GET', 'HEAD'] as const) {
        const fresh = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const answer = await fresh.fetch(cartRoute, { method });
          expect(answer.status(), `${method} needs authentication`).toBe(401);
          expect(answer.headers()['www-authenticate'], method).toBe('Bearer');
          if (method === 'GET') await expectApiError(answer, 401, 'AUTHENTICATION_REQUIRED');
        } finally {
          await fresh.dispose();
        }
      }
      for (const method of ['PUT', 'DELETE', 'PATCH'] as const) {
        const fresh = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const answer = await fresh.fetch(cartRoute, {
            method, headers: { 'Content-Type': 'application/json' }, data: JSON.stringify(body),
          });
          await expectApiError(answer, 403, 'ACCESS_DENIED');
          expect(answer.headers()['www-authenticate'], `${method} has no challenge`).toBeUndefined();
          // The CSRF filter may set XSRF-TOKEN before it refuses (as homeOffersApi.spec.ts allows); never a session or cart cookie.
          const cookies = answer.headersArray().filter(({ name }) => name.toLowerCase() === 'set-cookie')
            .map(({ value }) => value.split('=')[0]);
          expect(cookies.filter((name) => /^(MW_REFRESH|JSESSIONID)$/i.test(name) || /cart/i.test(name)), method).toEqual([]);
        } finally {
          await fresh.dispose();
        }
      }
    });
});
