import type { APIRequestContext, Page } from '@playwright/test';
import { ApiActor, createCategory, expect, test, token, type Category, type Product } from './catalogSupport';
import {
  expectSearchRejected, openSearch, searchApi, searchResponse, searchUi, seedSearchCatalog, seedSearchProduct,
  suggestionPattern, typeQuery, typo, word,
} from './searchSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 19 T7 resources spec (E2E-19-26, I1): relevance, suggestions, payload size and a hang bound with about 500
 * Products in one category. 480 fillers are inserted by SQL (E2E plan §6.4); 20 probes go through the staff API.
 * Test-first: the route is not public and the header has no search box yet.
 */
const tags = (gate: '@t19-api' | '@t19-ui') => ({ tag: ['@t19', '@t19-T7', gate, '@resources'] });

let http: APIRequestContext;
let category: Category;
let r: string;
let b: string;
let g: string;
let probes: Record<'exact' | 'longer' | 'inside' | 'brand' | 'generic1' | 'generic2', Product>;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  http = await playwright.request.newContext({ baseURL: apiUrl });
  const admin = await ApiActor.open(http, 'admin');
  const mark = word();
  category = await createCategory(admin, `Resources ${token()}`);
  expect(seedSearchCatalog(category.id, mark, 480), 'filler Products in the category').toBe(480);
  [r, b, g] = [word(), word(), word()];
  const probe = (fields: Record<string, unknown>) => seedSearchProduct(admin, category.id, {
    brandName: `Brand ${word()}`, genericName: `Salt ${word()}`, manufacturer: `Maker ${word()}`, ...fields,
  });
  probes = {
    exact: await probe({ name: r }),
    longer: await probe({ name: `${r}ine 250` }),
    inside: await probe({ name: `Co ${r} plus` }),
    brand: await probe({ name: word(), brandName: b }),
    generic1: await probe({ name: `Ga ${word()}`, genericName: g }),
    generic2: await probe({ name: `Gb ${word()}`, genericName: g }),
  };
  for (let n = 1; n <= 14; n += 1) await probe({ name: `${word()} ${n}` });
});
test.afterAll(async () => { await http?.dispose(); });

test.describe('E2E-19-26 about 500 Products', () => {
  test('E2E-19-26 relevance for exact, prefix, typo, brand and generic queries is stable', tags('@t19-api'),
    async ({ api }) => {
      const search = searchApi(api);
      const three = [probes.exact.id, probes.longer.id, probes.inside.id];
      const twice = async (q: string) => {
        const first = await search.ids({ q });
        expect(await search.ids({ q }), 'the same list on a second call').toEqual(first);
        return first;
      };
      expect(await twice(r)).toEqual(three);
      expect(await twice(r.slice(0, 6))).toEqual(three);
      const typed = await twice(typo(r));
      expect(typed.slice(0, 5)).toContain(probes.exact.id);
      for (const id of typed) expect(three).toContain(id);
      expect(await twice(b)).toEqual([probes.brand.id]);
      expect(await twice(typo(b))).toContain(probes.brand.id);
      expect(await twice(g)).toEqual([probes.generic1.id, probes.generic2.id]);
      expect(await twice(word())).toEqual([]);
    });

  test('E2E-19-26 suggestions and the results page follow the API order', tags('@t19-ui'), async ({ page, api }) => {
    const search = searchUi(page);
    await openSearch(page, '/');
    const queries = [r, typo(r), b, g];
    let last: string[] = [];
    for (const q of queries) {
      await waitForSearch(page, q);
      const items = (await searchApi(api).search({ q })).items;
      const shown = items.slice(0, 5);
      await expect(search.options).toHaveCount(shown.length);
      for (const [index, card] of shown.entries()) await expect(search.options.nth(index)).toHaveText(suggestionPattern(card));
      last = items.map((item) => item.name);
    }
    await search.input.press('Enter');
    await expect(page).toHaveURL(`${frontendUrl}/search`);
    await expect(search.cardNames).toHaveText(last);
  });

  test('E2E-19-26 a full page stays under 256 KiB and short queries never hang', tags('@t19-api'),
    async ({ api }, testInfo) => {
      const search = searchApi(api);
      const response = await search.raw({ q: 'pharma', categoryId: category.id });
      const text = await response.text();
      const first = await search.search({ q: 'pharma', categoryId: category.id });
      expect(first.items).toHaveLength(24);
      expect(first.totalItems).toBe(480);
      expect(Buffer.byteLength(text), 'page 0 payload bytes').toBeLessThan(262_144);
      expect((await search.search({ q: 'pharma', categoryId: category.id, page: 9 })).items).toHaveLength(24);
      await expectSearchRejected(await search.raw({ q: 'pharma', categoryId: category.id, page: 10 }));

      const queries = ['ph', 'pha', 'ta', r.slice(0, 2), r.slice(0, 3), r.slice(0, 4), typo(r), b.slice(0, 4),
        g.slice(0, 3), 'pharma'];
      const timings: { query: number; status: number; ms: number }[] = [];
      for (const [index, q] of queries.entries()) {
        const started = Date.now();
        const answer = await search.raw({ q, categoryId: category.id });
        timings.push({ query: index + 1, status: answer.status(), ms: Date.now() - started });
      }
      await testInfo.attach('search-timings', { body: JSON.stringify(timings), contentType: 'application/json' });
      for (const timing of timings) {
        expect(timing.status, `query ${timing.query} status`).toBe(200);
        expect(timing.ms, `query ${timing.query} finishes well before a hang`).toBeLessThan(5_000);
      }
    });
});

async function waitForSearch(page: Page, q: string): Promise<void> {
  const response = searchResponse(page, q);
  await typeQuery(page, q);
  await response;
}
