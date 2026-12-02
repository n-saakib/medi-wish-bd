import { expect, test } from './catalogSupport';
import { expectSearchRejected, openSearch, searchApi, searchResponse, searchUi, typeQuery, word } from './searchSupport';
import { seedCategory } from './storefrontSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 19 T7 smoke (E2E-19-23): type, see a suggestion, open `/search`, open the Product, and one rejected API call,
 * all within 30 s. Test-first: the header has no search box yet.
 */
test('E2E-19-23 search smoke: suggestion, results page, Product page and a rejected one-letter query',
  { tag: ['@t19', '@t19-T7', '@t19-ui', '@smoke'] }, async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const w = word();
    const [product] = (await seedCategory(admin, 1, { prefix: w })).products;
    const search = searchUi(page);
    const started = Date.now();
    await openSearch(page, '/');
    const response = searchResponse(page, w);
    await typeQuery(page, w);
    await response;
    await expect(search.option(product.name)).toBeVisible();
    await search.input.press('Enter');
    await expect(page).toHaveURL(`${frontendUrl}/search`);
    await expect(search.cards).toHaveCount(1);
    await search.cardLink(product.name).click();
    await expect(page).toHaveURL(`${frontendUrl}/products/${product.id}`);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(product.name);
    await expectSearchRejected(await searchApi(api).raw({ q: w[0] }));
    expect(Date.now() - started, 'the smoke path finishes within 30 s').toBeLessThan(30_000);
  });
