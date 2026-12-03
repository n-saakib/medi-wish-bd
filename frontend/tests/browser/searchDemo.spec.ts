import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  createCategory, createProduct, expect, medicineDraft, tabTo, test, updateProduct, type Product,
} from './catalogSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft } from './discountSupport';
import { validJpeg, validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import {
  expectExactPath, expectSearchRejected, failSearch, openSearch, recordSearches, searchApi, searchCopy, searchResponse,
  searchResponseWhere, searchUi, seedSearchProduct, selectedLabel, storedSearch, suggestionPattern, typeQuery, typo, word,
} from './searchSupport';
import { seedEquipment } from './storefrontSupport';
import { register, syntheticCustomer } from './support';
import { frontendUrl } from './testApi';

/** The only opt-in test. Ordinary runs skip the file before its calendar guard or fixtures run. */
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to save the Ticket 19 search demonstration.');
test.beforeEach(() => assertAwayFromDhakaMidnight());

async function searchFor(page: Page, text: string) {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  return response;
}

test('E2E-19-27 Ticket 19 search demonstration: suggestions, typos, results, filters, keyboard, states and privacy',
  { tag: ['@t19', '@t19-T8', '@t19-demo'] }, async ({ page, actors, api }, testInfo) => {
    test.setTimeout(300_000);
    const output = join(process.env.MEDI_WISH_DEMO_DIR!, testInfo.project.name);
    await mkdir(output, { recursive: true });
    const screenshot = async (name: string) => {
      const path = join(output, `${name}.png`);
      await page.screenshot({ path, fullPage: true });
      await testInfo.attach(name, { path, contentType: 'image/png' });
    };
    const admin = await actors('admin');
    const search = searchUi(page);
    const client = searchApi(api);
    const mark = word();
    const [brand, generic] = [word(), word()];
    const category = await createCategory(admin, `Demo Search ${mark}`);
    const medicines: Product[] = [];
    for (let index = 0; index < 26; index += 1) {
      const number = String(index + 1).padStart(2, '0');
      const fields: Record<string, unknown> = { name: `${mark} ${number}` };
      if (number === '05') Object.assign(fields, { brandName: brand, genericName: generic });
      medicines.push(await seedSearchProduct(admin, category.id, fields, `${40 + 24 * index}.00`,
        number === '07' ? `${(40 + 24 * 6) + 20}.00` : null));
    }
    const pictured = medicines[6];
    expect((await uploadImage(api, admin, pictured.id, validPng(), { altText: 'Front of the pack' })).status()).toBe(201);
    expect((await uploadImage(api, admin, pictured.id, validJpeg(),
      { altText: 'Back of the pack', name: 'back.jpg', mimeType: 'image/jpeg' })).status()).toBe(201);
    await discountApi(admin).create(discountDraft('CATEGORY', category.id, { kind: 'PERCENTAGE', value: '10' }));
    const hidden = await updateProduct(admin, await seedSearchProduct(admin, category.id, { name: `${mark} hidden` }),
      { active: false });
    const draft = await createProduct(admin, medicineDraft(category.id, { name: `${mark} draft` }));
    await seedEquipment(admin, category.id, { name: `${mark} kit` });

    const urls: string[] = [];
    page.on('request', (request) => { urls.push(request.url()); });
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) urls.push(frame.url()); });
    recordSearches(page);

    await test.step('1 (AC1): typing shows five suggestions in API order and See all results', async () => {
      await openSearch(page, '/');
      await searchFor(page, mark);
      const items = (await client.search({ q: mark })).items.slice(0, 5);
      await expect(search.options).toHaveCount(5);
      for (const [index, card] of items.entries()) await expect(search.options.nth(index)).toHaveText(suggestionPattern(card));
      await expect(search.seeAll).toBeVisible();
      await screenshot('01-suggestions');
    });

    await test.step('2 (AC2): one wrong letter still suggests the Products with their Sale Units', async () => {
      await searchFor(page, typo(mark));
      const items = (await client.search({ q: typo(mark) })).items;
      expect(items.length).toBeGreaterThan(0);
      await expect(search.options.first()).toContainText(items[0].saleUnit);
      await expect(search.list).not.toHaveText(/stock|availab/i);
      await screenshot('02-typo');
    });

    await test.step('3 (AC1): the brand name and the generic name both find the branded Product', async () => {
      for (const [index, q] of [brand, generic].entries()) {
        await searchFor(page, q);
        await expect(search.option(medicines[4].name)).toBeVisible();
        await screenshot(`03-field-${index + 1}`);
      }
    });

    await test.step('4 (AC3): the results page pages, filters, sorts and survives a reload', async () => {
      await searchFor(page, mark);
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      const total = (await client.search({ q: mark })).totalItems;
      await expect(search.heading).toHaveText(searchCopy.heading(mark));
      await expect(search.count).toHaveText(searchCopy.resultCount(total));
      await screenshot('04-results');
      const next = searchResponseWhere(page, (body) => body.page === 1);
      await search.next.click();
      await next;
      await expect(search.pageStatus).toHaveText('Page 2 of 2');
      const previous = searchResponseWhere(page, (body) => body.page === 0);
      await search.previous.click();
      await previous;
      await expect(search.pageStatus).toHaveText('Page 1 of 2');
      const filtered = searchResponseWhere(page, (body) => body.categoryId === category.id);
      await search.category.selectOption({ label: category.name });
      await filtered;
      const cheap = searchResponseWhere(page, (body) => body.price === 'UNDER_100');
      await search.price.selectOption({ label: searchCopy.priceOptions.UNDER_100 });
      await cheap;
      const sorted = searchResponseWhere(page, (body) => body.sort === 'PRICE_ASC');
      await search.sort.selectOption({ label: searchCopy.sortOptions.PRICE_ASC });
      await sorted;
      await expect(search.cardNames).toHaveText(await client.names(
        { q: mark, categoryId: category.id, price: 'UNDER_100', sort: 'PRICE_ASC' }));
      await screenshot('04-filtered');
      const stored = await storedSearch(page);
      const reloaded = searchResponse(page, mark);
      await page.reload();
      await reloaded;
      expect(await storedSearch(page)).toEqual(stored);
      await expect.poll(() => selectedLabel(search.price)).toBe(searchCopy.priceOptions.UNDER_100);
      await expect.poll(() => selectedLabel(search.sort)).toBe(searchCopy.sortOptions.PRICE_ASC);
      await screenshot('04-reloaded');
    });

    await test.step('5 (AC3): the keyboard opens a Product and Escape closes the list', async () => {
      await openSearch(page, '/');
      await tabTo(page, search.input);
      await searchFor(page, mark);
      await page.keyboard.press('Escape');
      await expect(search.list).toBeHidden();
      // Two presses: rows 0 and 1 are both Products, so Enter opens a Product whether or not reopening activates row 0.
      await page.keyboard.press('ArrowDown');
      await expect(search.list).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await screenshot('05-keyboard');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`^${frontendUrl}/products/`));
    });

    await test.step('6 (AC3): the empty state and a failed request with Try again', async () => {
      await openSearch(page, '/search');
      const empty = word();
      await searchFor(page, empty);
      await expect(search.emptyTitle(empty)).toBeVisible();
      await screenshot('06-empty');
      await failSearch(page, 1, mark);
      await typeQuery(page, mark);
      await expect(search.alert).toBeVisible();
      await screenshot('06-error');
      const retried = searchResponse(page, mark);
      await search.tryAgain.click();
      await retried;
      await expect(search.alert).toHaveCount(0);
      await expect(search.cards.first()).toBeVisible();
    });

    await test.step('7 (AC4): a Customer gets the guest results and short or long queries are rejected', async () => {
      await register(page, syntheticCustomer());
      await openSearch(page, '/');
      const response = await searchFor(page, mark);
      expect(await response.json()).toEqual(await (await client.raw({ q: mark })).json());
      await expectSearchRejected(await client.raw({ q: mark[0] }));
      await expectSearchRejected(await client.raw({ q: `${'a'.repeat(100)}b` }));
      await screenshot('07-customer');
    });

    await test.step('8 (R1): the inactive and the unpriced Product are in no list', async () => {
      for (const page0 of [0, 1]) {
        const ids = await client.ids({ q: mark, page: page0 });
        expect(ids).not.toContain(hidden.id);
        expect(ids).not.toContain(draft.id);
      }
      await search.input.press('Enter');
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      await expect(search.cardLink(hidden.name)).toHaveCount(0);
      await expect(search.cardLink(draft.name)).toHaveCount(0);
      await screenshot('08-hidden');
    });

    await test.step('9 (privacy): the URL stays /search and no recorded URL holds the search text', async () => {
      expectExactPath(page, '/search');
      expect(urls.some((url) => url.includes(mark)), 'no URL holds the search text').toBe(false);
    });
  });
