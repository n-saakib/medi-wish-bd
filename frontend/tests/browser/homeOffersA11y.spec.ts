import type { APIRequestContext } from '@playwright/test';
import { ApiActor, createCategory, expect, tabTo, test, token, type Product } from './catalogSupport';
import { discountApi, discountDraft } from './discountSupport';
import { homeOffers, offerProduct, resetOffers } from './homeOffersSupport';
import { validJpeg, validPng } from './imageFixtures';
import { uploadImage } from './productImageSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 18 T7 accessibility and layout checks (E2E-18-16…18): keyboard order and visible focus through the Offers
 * cards, headings and the labelled region, image names, 44 px targets, and four widths without horizontal scroll. One
 * shared fixture of five offers (one image with alt text, one without, one long name); the tests only read it.
 */
const t7 = { tag: ['@t18', '@t18-T7', '@t18-ui'] };

let http: APIRequestContext;
let products: Product[];

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000);
  await waitUntilAwayFromDhakaMidnight();
  http = await playwright.request.newContext({ baseURL: apiUrl });
  const admin = await ApiActor.open(http, 'admin');
  await resetOffers(admin);
  const mark = token();
  const category = await createCategory(admin, `A11y ${mark}`);
  products = [];
  for (const [name, value] of [['one', '50'], ['two', '40'], [`three ${'Extra long product name '.repeat(4)}`.trim(), '30'],
    ['four', '20'], ['five', '10']]) {
    const product = await offerProduct(admin, category.id, `A11y ${mark} ${name}`, '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', product.id, { kind: 'PERCENTAGE', value }));
    products.push(product);
  }
  const front = await uploadImage(http, admin, products[0].id, validPng(),
    { name: 'front.png', mimeType: 'image/png', altText: 'Front of the box' });
  expect(front.status(), 'image upload with alt text').toBe(201);
  const back = await uploadImage(http, admin, products[1].id, validJpeg(), { name: 'back.jpg', mimeType: 'image/jpeg' });
  expect(back.status(), 'image upload without alt text').toBe(201);
});

test.afterAll(async () => {
  await http?.dispose();
});

type Stop = { inOffers: boolean; index: number; isName: boolean; isAdd: boolean; isTile: boolean; visibleFocus: boolean };

test('E2E-18-16 Tab reaches each Offers card once, in order, with visible focus; Enter opens the Product; only the one Add',
  t7, async ({ page }) => {
    const view = storefront(page);
    const offers = homeOffers(page);
    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(5);

    const recorded: Stop[] = [];
    for (let presses = 0; presses < 160; presses += 1) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        const style = element ? getComputedStyle(element) : null;
        const card = element?.closest('section#offers article') ?? null;
        return {
          inOffers: element?.closest('section#offers') != null,
          index: card ? Array.from(document.querySelectorAll('section#offers article')).indexOf(card) : -1,
          isName: element?.matches('a.name') ?? false,
          isAdd: (element?.matches('button') ?? false) && /^Add .+ to cart$/.test(element?.getAttribute('aria-label') ?? ''),
          isTile: element?.matches('.cat-tile') ?? false,
          visibleFocus: style !== null && style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 3
            && style.outlineColor === 'rgb(227, 155, 46)',
        };
      });
      recorded.push(stop);
      if (stop.inOffers && stop.index === 4 && stop.isAdd) break;
    }
    const stops = recorded.filter((stop) => stop.inOffers);
    // Ticket 23: each card has two stops, its name link and then its Add button (D3/E10).
    expect(stops.map((stop) => [stop.index, stop.isName ? 'name' : stop.isAdd ? 'add' : 'other']),
      'each Offers card once, in order: its name link, then its Add button').toEqual(
      [0, 1, 2, 3, 4].flatMap((index) => [[index, 'name'], [index, 'add']]));
    for (const stop of stops) expect(stop.visibleFocus, 'visible focus on every Offers stop').toBe(true);
    const firstOffer = recorded.findIndex((stop) => stop.inOffers);
    expect(recorded.slice(firstOffer).some((stop) => stop.isTile), 'every category tile before the Offers').toBe(false);

    await expect(offers.imageLinks).toHaveCount(5);
    for (const link of await offers.imageLinks.all()) {
      await expect(link).toHaveAttribute('aria-hidden', 'true');
      await expect(link).toHaveAttribute('tabindex', '-1');
    }

    expect((await page.reload())?.status()).toBe(200);
    await tabTo(page, offers.nameLinks.first());
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/products/${products[0].id}`);
    await expect(view.heading).toHaveText(products[0].name);

    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(5);
    const offerButtons = await offers.section.locator('button').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label')));
    expect(offerButtons, 'exactly one Add per offer card, in order').toEqual(
      products.map((product) => `Add ${product.name} to cart`));
    await expect(offers.section.locator('input, select, textarea')).toHaveCount(0);
    await expect(offers.section.getByRole('link', { name: /add to cart|buy now|checkout|purchase/i })).toHaveCount(0);
    await expect(offers.section.locator('a[href*="/cart"], a[href*="/checkout"]')).toHaveCount(0);
    expect(await offers.section.innerText()).not.toMatch(/stock|availab|add to cart/i);
    const hrefs = await offers.section.locator('a[href]').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(hrefs.sort()).toEqual(products.flatMap((product) => [`/products/${product.id}`, `/products/${product.id}`]).sort());
  });

test('E2E-18-17 one h1, headings in order, a labelled Offers region, image names and 44 px targets', t7, async ({ page }) => {
  const view = storefront(page);
  const offers = homeOffers(page);
  await openStorefront(page, '/');
  await expect(offers.cards).toHaveCount(5);

  await expect(page.locator('h1')).toHaveCount(1);
  // Ticket 49: a Most Sold row (one more H2 after Offers) exists whenever the shared schema holds a ranking.
  const headings = await view.main.locator('h1, h2, h3, h4, h5, h6').evaluateAll((elements) =>
    elements.map((heading) => `${heading.tagName} ${heading.textContent?.trim()}`));
  expect(headings.filter((heading) => heading !== 'H2 Most Sold')).toEqual(['H1 Medi Wish', 'H2 Categories', 'H2 Offers']);
  expect(headings.slice(3).every((heading) => heading === 'H2 Most Sold'), 'only Most Sold may follow Offers').toBe(true);
  await expect(offers.region).toHaveCount(1);
  expect(await offers.region.getAttribute('id')).toBe('offers');

  // The card's image sits in the aria-hidden image link (the name link names the card), so names are read as attributes.
  const names = await offers.section.locator('img, [role="img"]').evaluateAll((images) =>
    images.map((image) => (image.getAttribute('alt') ?? image.getAttribute('aria-label') ?? '').trim()));
  expect(names).toHaveLength(5);
  for (const name of names) expect(name, 'every Offers image has a name').not.toBe('');
  await expect(offers.cards.nth(0).locator('img')).toHaveAttribute('alt', 'Front of the box');

  for (const link of await offers.section.locator('a[href]').all()) {
    if (!await link.isVisible()) continue;
    const box = await link.boundingBox();
    expect(box, 'a measurable link target').not.toBeNull();
    expect(box!.height, `44 px minimum height for ${await link.getAttribute('href')}`).toBeGreaterThanOrEqual(44);
  }
});

for (const [width, columns] of [[320, 2], [375, 2], [768, 3], [1280, 5]]) {
  test(`E2E-18-18 ${width} px: Offers fits without horizontal scroll in ${columns} columns`, t7, async ({ page }) => {
    const offers = homeOffers(page);
    await page.setViewportSize({ width, height: 800 });
    await openStorefront(page, '/');
    await expect(offers.cards).toHaveCount(5);

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    const scrollers = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)
        && element.scrollWidth > element.clientWidth + 1 && !element.matches('.catnav .container'))
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`));
    expect(scrollers, 'only the category bar scrolls horizontally').toEqual([]);
    const boxes = (await Promise.all((await offers.cards.all()).map((card) => card.boundingBox())))
      .filter((box): box is NonNullable<typeof box> => box !== null);
    expect(boxes).toHaveLength(5);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const top = Math.min(...boxes.map((box) => box.y));
    expect(new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x))).size).toBe(columns);
  });
}
