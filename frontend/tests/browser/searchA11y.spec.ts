import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ApiActor, chooseWithArrowKeys, expect, tabTo, test } from './catalogSupport';
import {
  expectTallTargets, failSearch, hasFocusRing, openSearch, searchApi, searchCopy, searchResponse, searchResponseWhere,
  searchUi, seedSearchProduct, typeQuery, word,
} from './searchSupport';
import { seedCategory } from './storefrontSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 19 T7 accessibility and layout specs (E2E-19-24, 25) for the header box and `/search`. One shared fixture: 25
 * Products whose names start with one `word()` (two result pages). Test-first: the header has no search box yet.
 */
const t7 = { tag: ['@t19', '@t19-T7', '@t19-ui'] };

let http: APIRequestContext;
let w: string;
let cheapest: string;

/**
 * 25 Products `${w} aa` … at 120.00 plus `${w} zz` at 10.00: 26 matches, two result pages. `zz` is last by best match
 * (page 2) and first by price, so a keyboard sort visibly changes the first card.
 */
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  http = await playwright.request.newContext({ baseURL: apiUrl });
  w = word();
  const admin = await ApiActor.open(http, 'admin');
  const { category } = await seedCategory(admin, 25, { prefix: w });
  cheapest = (await seedSearchProduct(admin, category.id, { name: `${w} zz` }, '10.00')).name;
});
test.afterAll(async () => { await http?.dispose(); });

async function searchFor(page: Page, text: string) {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  return response;
}

/** Opens `/search` and searches the shared word: 24 of 26 cards and a pager. */
async function openResults(page: Page) {
  await openSearch(page, '/search');
  await searchFor(page, w);
  await expect(searchUi(page).cards).toHaveCount(24);
}

async function tagName(locator: Locator): Promise<string> {
  return locator.evaluate((element) => element.tagName);
}

test.describe('E2E-19-24 accessibility', () => {
  test('E2E-19-24 the search form, combobox, list, selects, status and headings have roles and labels', t7,
    async ({ page }) => {
      const search = searchUi(page);
      for (const path of ['/', '/search']) {
        await openSearch(page, path);
        await expect(page.getByRole('search')).toHaveCount(1);
        await expect(search.input).toHaveAttribute('aria-autocomplete', 'list');
        await expect(search.input).toHaveAttribute('aria-expanded', 'false');
        await expect(search.input).toHaveAttribute('aria-controls', /\S/);
      }

      // The suggestion list exists only on `/`; `/search` shows results instead (implementation plan).
      await openSearch(page, '/');
      await searchFor(page, w);
      await expect(search.input).toHaveAttribute('aria-expanded', 'true');
      const controls = await search.input.getAttribute('aria-controls');
      expect(await search.list.getAttribute('id')).toBe(controls);
      for (const option of await search.allOptions.all()) await expect(option).toHaveAttribute('id', /\S/);

      await search.input.press('Escape');
      await search.submit.click();
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      await expect(search.cards).toHaveCount(24);
      for (const select of [search.category, search.price, search.sort]) expect(await tagName(select)).toBe('SELECT');
      await expect(search.status).toHaveCount(1);
      expect(await search.status.getAttribute('aria-live') ?? 'polite').toBe('polite');
      const headings = page.locator('h1');
      await expect(headings).toHaveCount(1);
      for (const image of await search.main.locator('img').all()) await expect(image).toHaveAttribute('alt', /\S/);

      const empty = word();
      await searchFor(page, empty);
      await expect(search.emptyTitle(empty)).toBeVisible();
      await expect(headings).toHaveCount(1);

      const failing = word();
      await failSearch(page, 1, failing);
      await typeQuery(page, failing);
      await expect(search.alert).toBeVisible();
      await expect(headings).toHaveCount(1);

      await typeQuery(page, '');
      await expect(search.prompt).toBeVisible();
      await expect(headings).toHaveCount(1);
    });

  test('E2E-19-24 every search control shows the focus ring and the sort works by keyboard alone', t7,
    async ({ page, api }) => {
      const search = searchUi(page);
      await openResults(page);
      await expect(search.cardNames.first()).not.toHaveText(cheapest);
      for (const control of [search.input, search.submit, search.category, search.price, search.sort,
        search.cardNames.first(), search.next]) {
        await tabTo(page, control);
        expect(await hasFocusRing(control), 'a visible focus ring').toBe(true);
        if (control !== search.sort) continue;
        // Keyboard-only sort while the select has focus: the cheapest Product moves from page 2 to the first card.
        const sorted = searchResponseWhere(page, (body) => body.sort === 'PRICE_ASC');
        await chooseWithArrowKeys(page, search.sort, searchCopy.sortOptions.PRICE_ASC);
        expect((await sorted).request().postDataJSON().q).toBe(w);
        await expect(search.cardNames.first()).toHaveText(cheapest);
        await expect(search.cards).toHaveCount(24);
        await expect(search.cardNames).toHaveText(await searchApi(api).names({ q: w, sort: 'PRICE_ASC' }));
      }
    });

  test('E2E-19-24 every target is at least 44 px tall in each state and in the suggestion list', t7,
    async ({ page }) => {
      const search = searchUi(page);
      await openResults(page);
      await expectTallTargets([search.form, search.main]);
      const empty = word();
      await searchFor(page, empty);
      await expect(search.emptyTitle(empty)).toBeVisible();
      await expectTallTargets([search.form, search.main]);
      const failing = word();
      await failSearch(page, 1, failing);
      await typeQuery(page, failing);
      await expect(search.alert).toBeVisible();
      await expectTallTargets([search.form, search.main]);

      await openSearch(page, '/');
      await searchFor(page, w);
      await expect(search.list).toBeVisible();
      await expectTallTargets([search.form, search.list]);
      for (const option of await search.allOptions.all()) {
        expect((await option.boundingBox())?.height ?? 0, 'option height').toBeGreaterThanOrEqual(44);
      }
    });
});

const viewports = [
  { label: 'narrow', width: 375, height: 812 },
  { label: 'wide', width: 1280, height: 800 },
] as const;

test.describe('E2E-19-25 layouts', () => {
  for (const viewport of viewports) {
    test(`E2E-19-25 ${viewport.label} ${viewport.width}×${viewport.height}: no horizontal scroll, box placement and grid columns`,
      t7, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const search = searchUi(page);
        const noScroll = async (state: string) => {
          const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
          expect(widths.scroll, `no horizontal page scroll: ${state}`).toBeLessThanOrEqual(widths.inner);
        };
        const inside = async (locator: Locator, name: string) => {
          const box = await locator.boundingBox();
          expect(box, `${name} is measurable`).not.toBeNull();
          expect(box!.x, `${name} starts inside the viewport`).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width, `${name} ends inside the viewport`).toBeLessThanOrEqual(viewport.width);
        };

        for (const path of ['/', '/categories', '/search']) {
          await openSearch(page, path);
          await noScroll(path);
        }
        await expect(search.prompt).toBeVisible();
        const input = await search.input.boundingBox();
        expect(input?.width ?? 0, 'search box width').toBeGreaterThanOrEqual(200);

        await searchFor(page, w);
        await expect(search.cards).toHaveCount(24);
        await noScroll('results');
        for (const [select, name] of [[search.category, 'category'], [search.price, 'price'], [search.sort, 'sort']] as const) {
          await expect(select).toBeVisible();
          await inside(select, name);
        }
        const boxes = (await Promise.all((await search.cards.all()).map((card) => card.boundingBox())))
          .filter((box): box is NonNullable<typeof box> => box !== null);
        const top = Math.min(...boxes.map((box) => box.y));
        const columns = new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x))).size;
        if (viewport.label === 'narrow') expect(columns, 'grid columns').toBe(2);
        else expect(columns, 'grid columns').toBeGreaterThanOrEqual(4);

        await openSearch(page, '/');
        await searchFor(page, w);
        await expect(search.list).toBeVisible();
        await noScroll('suggestion list');
        await inside(search.list, 'suggestion list');

        const form = (await search.form.boundingBox())!;
        const logo = (await page.getByRole('banner').getByRole('link').first().boundingBox())!;
        if (viewport.label === 'narrow') {
          expect(form.y, 'the box wraps under the logo row').toBeGreaterThanOrEqual(logo.y + logo.height);
        } else {
          expect(form.y < logo.y + logo.height && form.y + form.height > logo.y, 'the box shares the logo row').toBe(true);
        }
      });
  }
});
