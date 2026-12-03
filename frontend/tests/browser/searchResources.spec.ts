import type { APIRequestContext, Page } from '@playwright/test';
import { ApiActor, createCategory, expect, test, token, type Category } from './catalogSupport';
import {
  openSearch, searchApi, searchResponse, searchUi, seedSearchCatalog, seedSearchProduct, suggestionPattern, typeQuery,
  typo, word,
} from './searchSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 19 T7 resources spec (E2E-19-26, I1 in the browser): suggestions and the results page on about 500 Products in
 * one category. 480 fillers are inserted by SQL (E2E plan §6.4); 20 probes go through the staff API. API relevance,
 * payload size and short-query timings on the same catalog size are proven by `PublicSearchRelevanceIT` and
 * `PublicSearchQueriesIT`.
 */
const tags = { tag: ['@t19', '@t19-T7', '@t19-ui', '@resources'] };

let http: APIRequestContext;
let category: Category;
let r: string;
let b: string;
let g: string;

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
  await probe({ name: r });
  await probe({ name: `${r}ine 250` });
  await probe({ name: `Co ${r} plus` });
  await probe({ name: word(), brandName: b });
  await probe({ name: `Ga ${word()}`, genericName: g });
  await probe({ name: `Gb ${word()}`, genericName: g });
  for (let n = 1; n <= 14; n += 1) await probe({ name: `${word()} ${n}` });
});
test.afterAll(async () => { await http?.dispose(); });

test('E2E-19-26 suggestions and the results page follow the API order on about 500 Products', tags,
  async ({ page, api }) => {
    const search = searchUi(page);
    await openSearch(page, '/');
    let last: string[] = [];
    for (const q of [r, typo(r), b, g]) {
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

async function waitForSearch(page: Page, q: string): Promise<void> {
  const response = searchResponse(page, q);
  await typeQuery(page, q);
  await response;
}
