import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import {
  activeProduct, ApiActor, createCategory, createProduct, expect, findCategory, medicineDraft, tabTo, test, token,
  updateCategory, updateProduct,
} from './catalogSupport';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';
import { discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { validJpeg, validPng } from './imageFixtures';
import { publicImage, uploadImage, type ImageView, type UploadOptions } from './productImageSupport';
import { startStorefront } from './storefrontServer';
import {
  aboutRows, badgeText, canonical, copyPattern, firstCategories, injection, malformedIds, navCategoryCount, normalizedMain,
  normalizedText, openStorefront, orderedNames, pageOf, pageTitle, productCount, publicCatalog, seedCategory, serverHtml,
  showsMrp, storefront, storefrontCopy, storefrontPageSize, taka, unknownId, watchForInjection, type StorefrontFixture,
} from './storefrontSupport';
import { register, syntheticCustomer } from './support';
import { apiUrl, frontendUrl, outageSitePort } from './testApi';

/** The public storefront: a guest's journey, server HTML, images, hidden pages, injected text, privacy and layout. */

/** Runs `inspect` on `path` opened with JavaScript disabled, so everything it sees came from the server. */
async function withServerPage<T>(browser: Browser, path: string, inspect: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ baseURL: frontendUrl, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await openStorefront(page, path);
    return await inspect(page);
  } finally {
    await context.close();
  }
}

/** The absolute URL a link points to, so relative (`?page=2`) and root-relative hrefs compare alike. */
async function target(link: Locator): Promise<string> {
  const href = await link.getAttribute('href');
  expect(href, 'the link has an href').not.toBeNull();
  return new URL(href!, link.page().url()).href;
}

async function mainText(page: Page): Promise<string> {
  return normalizedMain(await storefront(page).main.innerText());
}

async function uploaded(api: APIRequestContext, admin: ApiActor, productId: string, bytes: Buffer,
                        options: UploadOptions = {}): Promise<ImageView> {
  const response = await uploadImage(api, admin, productId, bytes, options);
  expect(response.status(), 'image upload').toBe(201);
  return await response.json() as ImageView;
}

async function expectWebp(request: APIRequestContext, src: string): Promise<void> {
  const optimized = await request.get(src, { headers: { Accept: 'image/webp,*/*' } });
  expect(optimized.status(), 'the optimizer serves the public image').toBe(200);
  expect(optimized.headers()['content-type']).toBe('image/webp');
}

/** JSON keys may be plain or escaped inside the RSC payload; `status` counts only with a staff ProductStatus value. */
const staffKeys = [/\\?"version\\?"\s*:/, /updatedBy/, /\\?"status\\?"\s*:\s*\\?"(ACTIVE|INACTIVE|NEEDS_PRICE)\\?"/];

/** No purchase link in main, including an icon-only one with no visible text; the cart actions are buttons. */
async function expectNoPurchaseLinks(page: Page): Promise<void> {
  const main = storefront(page).main;
  await expect(main.getByRole('link', { name: /add to cart|buy now|checkout|purchase/i })).toHaveCount(0);
  await expect(main.locator('a[href*="/cart"], a[href*="/checkout"]')).toHaveCount(0);
}

/** No element, handler or script was created from catalog data. Works with JavaScript on and off. */
async function expectNoInjectedMarkup(page: Page): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.locator('script'), 'no script element inside main').toHaveCount(0);
  await expect(main.locator('svg[onload], img[src="x"], b, [onerror], [onload], [onmouseover]'),
    'no element made from injected markup').toHaveCount(0);
  const executable = await page.locator('script').evaluateAll((scripts) =>
    scripts.filter((script) => (script.textContent ?? '').trim() === 'window.__t17=1').length);
  expect(executable, 'the injected script text never became a script element').toBe(0);
}

/** Raw markup the injected strings would produce if they were ever written as HTML instead of escaped text. */
const rawInjectedMarkup = ['<script>window.__t17', '<img src=x', '<svg onload', '<b onmouseover', '<b>bold</b>'];

type Focused = { zone: 'bar' | 'card' | 'pager' | 'other'; index: number; label: string; visibleFocus: boolean };

/** Where keyboard focus is now: which storefront zone, the element's index inside it, and whether focus is visible. */
function focused(page: Page): Promise<Focused> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return { zone: 'other', index: -1, label: '', visibleFocus: false };
    const style = getComputedStyle(element);
    const visibleFocus = style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 3
      && style.outlineColor === 'rgb(227, 155, 46)';
    const label = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();
    const bar = element.closest('nav[aria-label="Categories"]');
    if (bar) {
      // The bar scrolls horizontally, so its padding box clips the ring unless the ring stays inside it vertically.
      const ring = Math.max(0, Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset));
      const link = element.getBoundingClientRect();
      const scroller = element.closest('.catnav-links') ?? bar;
      const clipTop = scroller.getBoundingClientRect().top + scroller.clientTop;
      const ringInside = link.top - ring >= clipTop && link.bottom + ring <= clipTop + scroller.clientHeight;
      return { zone: 'bar', index: Array.from(bar.querySelectorAll('a')).indexOf(element as HTMLAnchorElement), label,
        visibleFocus: visibleFocus && ringInside };
    }
    const pager = element.closest('nav[aria-label="Pagination"]');
    if (pager) return { zone: 'pager', index: Array.from(pager.querySelectorAll('a')).indexOf(element as HTMLAnchorElement), label, visibleFocus };
    const card = element.closest('main article');
    if (card) return { zone: 'card', index: Array.from(document.querySelectorAll('main article')).indexOf(card), label, visibleFocus };
    return { zone: 'other', index: -1, label, visibleFocus };
  }) as Promise<Focused>;
}

/** Presses Tab from the top of the page until focus reaches the pagination nav, recording every stop. */
async function tabUntilPager(page: Page, limit = 160): Promise<Focused[]> {
  const stops: Focused[] = [];
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press('Tab');
    const stop = await focused(page);
    stops.push(stop);
    if (stop.zone === 'pager') return stops;
  }
  throw new Error(`Pagination not reached with ${limit} Tab presses`);
}

/** Asserts bar links in DOM order, then every card in grid order, then the pagination link `pagerLabel`. */
function expectStorefrontOrder(stops: Focused[], barLinks: number, cards: number, pagerLabel: string): void {
  const position = (zone: Focused['zone']) => stops.map((stop, at) => (stop.zone === zone ? at : -1)).filter((at) => at >= 0);
  const bar = stops.filter((stop) => stop.zone === 'bar').map((stop) => stop.index);
  const card = stops.filter((stop) => stop.zone === 'card').map((stop) => stop.index);
  expect(bar, 'every category bar link once, in order').toEqual(Array.from({ length: barLinks }, (_, index) => index));
  expect([...new Set(card)], 'every card, in grid order').toEqual(Array.from({ length: cards }, (_, index) => index));
  expect(card, 'card focus never goes back').toEqual([...card].sort((a, b) => a - b));
  expect(Math.max(...position('bar')), 'the bar comes before the cards').toBeLessThan(Math.min(...position('card')));
  expect(Math.max(...position('card')), 'the cards come before pagination').toBeLessThan(Math.min(...position('pager')));
  expect(stops.at(-1)!.label).toBe(pagerLabel);
  for (const stop of stops.filter((item) => item.zone !== 'other')) {
    expect(stop.visibleFocus, `visible focus on ${stop.zone} "${stop.label}"`).toBe(true);
  }
}

/** Every visible link and button inside `scopes` is at least 44 px tall. */
async function expectTallTargets(scopes: Locator[]): Promise<void> {
  for (const scope of scopes) {
    for (const control of await scope.locator('a[href], button').all()) {
      if (!await control.isVisible()) continue;
      const box = await control.boundingBox();
      const name = (await control.getAttribute('aria-label')) ?? (await control.innerText()).trim();
      expect(box, `a measurable target for "${name}"`).not.toBeNull();
      expect(box!.height, `44 px minimum height for "${name}"`).toBeGreaterThanOrEqual(44);
    }
  }
}

test.describe('a listed category of 25 discounted Products', () => {
  let http: APIRequestContext;
  let admin: ApiActor;
  let fixture: StorefrontFixture;
  let galleryImages: ImageView[];
  const url = (suffix = '') => `/categories/${fixture.category.id}${suffix}`;
  const detailsPath = () => `/products/${fixture.products[0].id}`;
  const storePaths = () => ['/', '/categories', url(), detailsPath()];

  // Seeded once per worker. products[0] has two images, products[2] one without alt text, products[1] none.
  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    await waitUntilAwayFromDhakaMidnight();
    http = await playwright.request.newContext({ baseURL: apiUrl });
    admin = await ApiActor.open(http, 'admin');
    await resetOffers(admin);
    fixture = await seedCategory(admin, storefrontPageSize + 1, {
      sellingPrice: '150.00', mrp: '160.00', overrides: { description: 'Line one\nLine two', requireValidation: true },
    });
    await discountApi(admin).create(discountDraft('CATEGORY', fixture.category.id, { kind: 'PERCENTAGE', value: '10' }));
    const [gallery, , fallback] = fixture.products;
    galleryImages = [
      await uploaded(http, admin, gallery.id, validPng(), { altText: 'Front of the box' }),
      await uploaded(http, admin, gallery.id, validJpeg(), { name: 'side.jpg', mimeType: 'image/jpeg' }),
    ];
    await uploaded(http, admin, fallback.id, validPng());
  });
  test.afterAll(async () => { await http?.dispose(); });

  test('E2E-17-07 E2E-17-18 a guest goes from home to all categories, a category, its second page and a Product; the bar follows, a reload is equal and no request is authorized',
    { tag: ['@t17', '@t17-ui', '@smoke'] }, async ({ page, api }) => {
      const withAuthorization: string[] = [];
      const headerChecks: Promise<void>[] = [];
      page.on('request', (request) => {
        headerChecks.push(request.allHeaders().then((headers) => {
          if ('authorization' in headers) withAuthorization.push(new URL(request.url()).pathname);
        }, () => undefined));
      });
      const listed = firstCategories(await publicCatalog(api).categories());
      const firstNames = listed.map((category) => category.name);
      const bar = [...firstNames, storefrontCopy.allCategories];
      const last = fixture.products[24];
      const current = (await publicCatalog(api).product(last.id)).price.price;
      const view = storefront(page);
      const marked = view.categoryNav.locator('a[aria-current]');
      const started = Date.now();

      await test.step('home shows the first categories', async () => {
        await openStorefront(page, '/');
        await expect(view.homeCategories.locator('.cat-tile')).toHaveText(firstNames);
        await expect(view.categoryNavLinks).toHaveText(bar);
        expect(await target(view.seeAll)).toBe(`${frontendUrl}/categories`);
      });

      await test.step('all categories, then the category and its second page', async () => {
        await view.allCategoriesLink.click();
        await expect(page).toHaveURL('/categories');
        await expect(view.allCategoriesLink).toHaveAttribute('aria-current', 'page');
        await expect(marked).toHaveCount(1);
        await view.main.getByRole('link', { name: fixture.category.name, exact: true }).click();
        await expect(page).toHaveURL(url());
        await expect(view.cards).toHaveCount(24);
        await expect(view.cardLink(fixture.products[0].name)).toBeVisible();
        await expect(view.pageStatus).toHaveText(pageOf(1, 2));
        await expect(view.breadcrumbLinks.last()).toHaveAttribute('aria-current', 'page');

        await view.next.click();
        await expect(page).toHaveURL(url('?page=2'));
        await expect(view.cards).toHaveCount(1);
        await expect(view.breadcrumbLinks.last(), 'a later page is not the category link it shows')
          .toHaveAttribute('aria-current', 'true');
      });

      await test.step('the Product reads the same after a reload', async () => {
        await view.cardLink(last.name).click();
        await expect(page).toHaveURL(`/products/${last.id}`);
        await expect(view.heading).toHaveText(last.name);
        await expect(view.price).toHaveText([taka(current)]);
        await expect(view.categoryNavLinks).toHaveText(bar);
        expect(Date.now() - started, 'the guest journey stays under 30 s').toBeLessThan(30_000);
        const before = await mainText(page);
        await page.reload();
        await expect(view.heading).toHaveText(last.name);
        expect(await mainText(page)).toBe(before);
        // Checked here: the headers of a prefetch that the next navigation cancels never arrive.
        await Promise.all(headerChecks);
        expect(withAuthorization, 'no request carried an Authorization header').toEqual([]);
      });

      await test.step('the bar marks the category of the shown page only', async () => {
        const [first] = listed;
        const firstLink = view.categoryNav.getByRole('link', { name: first.name, exact: true });
        await openStorefront(page, `/categories/${first.id}`);
        await expect(firstLink).toHaveAttribute('aria-current', 'page');
        await expect(firstLink).toHaveClass('is-active');
        await expect(marked).toHaveCount(1);
        await expect(view.breadcrumbLinks.last()).toHaveAttribute('aria-current', 'page');

        await view.cards.first().getByRole('link').first().click();
        await expect(page).toHaveURL(/\/products\//);
        await expect(firstLink, 'a Product marks its category without calling it the page').toHaveAttribute('aria-current', 'true');
        await expect(marked).toHaveCount(1);
        await expect(view.breadcrumbLinks).toHaveText([storefrontCopy.home, first.name]);
        await expect(view.breadcrumb.locator('a[aria-current]'), 'a Product breadcrumb marks no link').toHaveCount(0);
      });
    });

  test('E2E-17-05 E2E-17-10 with JavaScript off, home, /categories, both category pages, an empty category and a Product hold title, canonical, cards, prices and details, and no stock wording',
    { tag: ['@chrome-only', '@t17', '@t17-ui', '@regression'] }, async ({ browser, api, page }) => {
      const { category } = fixture;
      const forbiddenWords = /stock|availab|add to cart/i;
      const forbiddenDetailWords = /stock|availab/i;
      const listed = await publicCatalog(api).categoryPage(category.id, 0);

      await test.step('home has an absolute canonical', async () => {
        const home = await serverHtml(browser, '/');
        expect(home.status).toBe(200);
        expect(home.canonical).toBe(canonical('/'));
      });

      await test.step('the first category page', async () => {
        const html = await serverHtml(browser, url());
        expect(html.status).toBe(200);
        expect(html.title).toBe(pageTitle(category.name));
        expect(html.canonical).toBe(`${frontendUrl}/categories/${category.id}`);
        expect(html.canonical).toBe(canonical(url()));
        expect(html.metaDescription).toBe(`${category.name} at Medi Wish: ${productCount(25)}.`);
        expect(html.h1).toHaveLength(1);
        expect(html.h1[0]).toContain(category.name);
        expect(html.mainText).toContain(productCount(25));
        expect(html.mainText).not.toMatch(forbiddenWords);
        expect(html.cardNames).toEqual(listed.items.map((card) => card.name));
        expect(html.cardNames).toEqual(fixture.products.slice(0, 24).map((product) => product.name));

        await withServerPage(browser, url(), async (server) => {
          const view = storefront(server);
          await expect(view.cards).toHaveCount(24);
          await expect(view.cards.locator('.price')).toHaveText(listed.items.map((card) => taka(card.price.price)));
          await expect(view.cards.locator('s.price-was'))
            .toContainText(listed.items.map((card) => taka(card.price.sellingPrice)));
          await expect(view.cards.locator('.badge-sale')).toHaveText(listed.items.map((card) => badgeText(card.price.discount!)));
          const destinations = await Promise.all(listed.items.map((card) => target(view.cardLink(card.name))));
          expect(destinations).toEqual(listed.items.map((card) => `${frontendUrl}/products/${card.id}`));
          const [first] = listed.items;
          await expect(view.card(first.name)).toContainText(first.genericName!);
          await expect(view.card(first.name)).toContainText(first.saleUnit);
          await expect(view.pageStatus).toHaveText(pageOf(1, 2));
          await expect(view.previous).toHaveCount(0);
          expect(await target(view.next)).toBe(`${frontendUrl}${url('?page=2')}`);
        });
      });

      await test.step('the second category page has its own canonical', async () => {
        const html = await serverHtml(browser, url('?page=2'));
        expect(html.status).toBe(200);
        expect(html.canonical).toBe(canonical(url('?page=2')));
        expect(html.canonical!.endsWith('?page=2')).toBe(true);
        expect(html.title).toBe(pageTitle(category.name));
        expect(html.cardNames).toEqual([fixture.products[24].name]);
        await withServerPage(browser, url('?page=2'), async (server) => {
          const view = storefront(server);
          expect(await target(view.cardLink(fixture.products[24].name)))
            .toBe(`${frontendUrl}/products/${fixture.products[24].id}`);
          await expect(view.pageStatus).toHaveText(pageOf(2, 2));
          await expect(view.next).toHaveCount(0);
          expect(await target(view.previous), 'page 2 links back to the bare URL').toBe(`${frontendUrl}${url()}`);
        });
      });

      await test.step('the Product page', async () => {
        const [product] = fixture.products;
        const details = await publicCatalog(api).product(product.id);
        expect(showsMrp(details.price)).toBe(true);
        const html = await serverHtml(browser, detailsPath());
        expect(html.status).toBe(200);
        expect(html.title).toBe(pageTitle(product.name));
        expect(html.metaDescription).toBe('Line one Line two');
        expect(html.canonical).toBe(canonical(detailsPath()));
        expect(html.h1).toEqual([product.name]);
        expect(html.mainText).not.toMatch(forbiddenDetailWords);

        await withServerPage(browser, detailsPath(), async (server) => {
          const view = storefront(server);
          await expect(view.price).toHaveText([taka(details.price.price)]);
          await expect(view.wasPrice).toHaveCount(1);
          await expect(view.wasPrice).toContainText(taka(details.price.sellingPrice));
          await expect(view.badge).toHaveText([badgeText(details.price.discount!)]);
          await expect(view.badge).toHaveText(['10% OFF']);
          await expect(view.mrpLabel).toHaveText([`MRP ${taka(details.price.mrp!)}`]);
          const struckMrp = await view.mrpLabel.evaluateAll((labels) => labels.some((label) => {
            for (let element: Element | null = label; element; element = element.parentElement) {
              if (element.matches('s, del') || getComputedStyle(element).textDecorationLine.includes('line-through')) return true;
            }
            return false;
          }));
          expect(struckMrp, 'the MRP label and its ancestors are never struck').toBe(false);
          await expect(view.reviewNote).toBeVisible();
          await expect(view.breadcrumbLinks).toHaveText([storefrontCopy.home, category.name]);
          expect(await target(view.breadcrumbLinks.first())).toBe(`${frontendUrl}/`);
          expect(await target(view.breadcrumbLinks.last())).toBe(`${frontendUrl}${url()}`);
          expect(await aboutRows(view.about)).toEqual([
            [storefrontCopy.brand, product.brandName], [storefrontCopy.genericName, product.genericName],
            [storefrontCopy.dosageForm, product.dosageForm], [storefrontCopy.manufacturer, product.manufacturer],
            [storefrontCopy.saleUnit, product.saleUnit],
          ]);
          expect(await view.about.locator('.about-text').evaluate((element) => element.textContent))
            .toBe('Line one\nLine two');
          expect(await view.about.locator('.about-text').innerText(), 'description line breaks stay visible')
            .toBe('Line one\nLine two');
        });
      });

      await test.step('/categories lists every listable category in API order, more than the bar shows', async () => {
        const own: string[] = [];
        for (const name of orderedNames(`Aisle ${token()}`, 9)) own.push((await seedCategory(admin, 1, { name })).category.id);
        const categories = await publicCatalog(api).categories();
        expect(categories.map((item) => item.id).filter((id) => own.includes(id))).toEqual(own);
        expect(categories.length).toBeGreaterThan(navCategoryCount);

        const html = await serverHtml(browser, '/categories');
        expect(html.status).toBe(200);
        expect(html.title).toBe(pageTitle(storefrontCopy.categoriesTitle));
        expect(html.canonical).toBe(canonical('/categories'));
        expect(html.metaDescription).toBe('All Medi Wish product categories.');
        expect(html.h1).toEqual([storefrontCopy.categoriesTitle]);
        await withServerPage(browser, '/categories', async (server) => {
          const view = storefront(server);
          await expect(view.tiles).toHaveText(categories.map((item) => item.name));
          const hrefs = await view.tiles.evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('href') ?? ''));
          expect(hrefs.map((href) => new URL(href, frontendUrl).pathname))
            .toEqual(categories.map((item) => `/categories/${item.id}`));
          await expect(view.categoryNavLinks, 'the bar still shows 8 plus All categories').toHaveCount(navCategoryCount + 1);
        });
      });

      await test.step('an empty active category shows the empty state without a pager', async () => {
        const empty = await createCategory(admin, `Empty ${token()}`);
        const html = await serverHtml(browser, `/categories/${empty.id}`);
        expect(html.status).toBe(200);
        expect(html.title).toBe(pageTitle(empty.name));
        await withServerPage(browser, `/categories/${empty.id}`, async (server) => {
          const view = storefront(server);
          await expect(view.heading).toContainText(empty.name);
          await expect(view.emptyTitle).toBeVisible();
          await expect(view.main.getByText(storefrontCopy.emptyText, { exact: true })).toBeVisible();
          const browse = view.main.getByRole('link', { name: storefrontCopy.browseCategories, exact: true });
          expect(await target(browse)).toBe(`${frontendUrl}/categories`);
          await expect(view.cards).toHaveCount(0);
          await expect(view.pagination).toHaveCount(0);
          await expect(view.notFoundTitle).toHaveCount(0);
        });
      });

      await test.step('one cart action per Product and no stock wording', async () => {
        const [pictured, plain] = fixture.products;
        const view = storefront(page);
        const headerCartLink = page.getByRole('banner').locator('a[href="/cart"]');
        const buttonNames = () => view.main.locator('button').evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('aria-label') ?? element.textContent?.trim() ?? ''));

        await openStorefront(page, url());
        await expect(view.cards).toHaveCount(24);
        await expect(headerCartLink, 'the one header cart link').toHaveCount(1);
        expect(await buttonNames(), 'exactly one Add per card, in the public order')
          .toEqual(listed.items.map((card) => `Add ${card.name} to cart`));
        await expect(view.main.locator('input, select, textarea')).toHaveCount(0);
        await expectNoPurchaseLinks(page);
        expect(await view.main.innerText()).not.toMatch(forbiddenWords);

        await openStorefront(page, `/products/${pictured.id}`);
        await expect(view.thumbnails).toHaveCount(2);
        await expect(headerCartLink, 'the one header cart link').toHaveCount(1);
        expect([...await buttonNames()].sort(), 'the gallery thumbnails and the one Add to cart form').toEqual([
          'Add to cart', `Decrease quantity of ${pictured.name}`, 'Image 1', 'Image 2', `Increase quantity of ${pictured.name}`,
        ].sort());
        await expect(view.main.locator('select, textarea')).toHaveCount(0);
        await expect(view.main.locator('input'), 'only the quantity input').toHaveCount(1);
        await expect(view.main.getByLabel('Quantity', { exact: true })).toBeVisible();
        await expectNoPurchaseLinks(page);
        expect(await view.main.innerText()).not.toMatch(forbiddenDetailWords);

        await openStorefront(page, `/products/${plain.id}`);
        await expect(view.heading).toHaveText(plain.name);
        await expect(headerCartLink, 'the one header cart link').toHaveCount(1);
        expect([...await buttonNames()].sort(), 'only the Add to cart form').toEqual(
          ['Add to cart', `Decrease quantity of ${plain.name}`, `Increase quantity of ${plain.name}`].sort());
        await expect(view.main.locator('select, textarea')).toHaveCount(0);
        await expect(view.main.locator('input'), 'only the quantity input').toHaveCount(1);
        await expectNoPurchaseLinks(page);
        expect(await view.main.innerText()).not.toMatch(forbiddenDetailWords);
      });
    });

  test('E2E-17-06 E2E-17-19 card and gallery images come from the optimizer as WebP with stored or fallback alt, a Product without images shows the placeholder, and thumbnails work with Enter and Space',
    { tag: ['@t17', '@t17-ui', '@cross-15-17'] }, async ({ browser, request, api, page }) => {
      const [gallery, without, fallback] = fixture.products;
      const catalog = publicCatalog(api);
      const details = await catalog.product(gallery.id);
      expect(details.images).toHaveLength(2);

      await test.step('server-rendered card images', async () => {
        const pageView = await catalog.categoryPage(fixture.category.id, 0);
        const fallbackDetails = await catalog.product(fallback.id);
        const expectedImages = [
          { product: gallery, image: details.images[0]! },
          { product: fallback, image: fallbackDetails.images[0]! },
        ] as const;
        expect(pageView.items.find(({ id }) => id === gallery.id)?.image).toEqual(details.images[0]);
        expect(pageView.items.find(({ id }) => id === fallback.id)?.image).toEqual(fallbackDetails.images[0]);

        await withServerPage(browser, url(), async (server) => {
          const view = storefront(server);
          for (const { product, image } of expectedImages) {
            const picture = view.card(product.name).locator('img');
            await expect(picture).toHaveCount(1);
            await expect(picture).toHaveAttribute('alt', image.altText ?? `${product.name}, image 1`);
            const src = (await picture.getAttribute('src')) ?? '';
            expect(src).toMatch(/^\/_next\/image\?url=/);
            expect(new URL(src, frontendUrl).searchParams.get('url')).toBe(publicImage(image.url));
            await expectWebp(request, src);
          }
          const placeholder = view.card(without.name);
          await expect(placeholder.locator('img')).toHaveCount(0);
          await expect(placeholder.locator('[role="img"]')).toHaveCount(1);
        });
      });

      await test.step('the gallery shows every image in order with its stored or fallback alt', async () => {
        await withServerPage(browser, `/products/${gallery.id}`, async (server) => {
          const view = storefront(server);
          await expect(view.thumbnails).toHaveCount(2);
          await expect(view.thumbnails.first()).toHaveAttribute('aria-pressed', 'true');
          await expect(view.thumbnails.last()).toHaveAttribute('aria-pressed', 'false');
          const large = view.main.locator('.gallery-main img');
          const thumbnails = view.thumbnails.locator('img');
          const pictures = await thumbnails.evaluateAll((images) =>
            images.map((image) => ({ alt: image.getAttribute('alt'), src: image.getAttribute('src') ?? '' })));
          const expected = details.images.map((image, index) => ({
            alt: image.altText ?? `${gallery.name}, image ${index + 1}`,
            url: publicImage(image.url),
          }));
          expect(pictures.map(({ alt, src }) => ({ alt, url: new URL(src, frontendUrl).searchParams.get('url') })))
            .toEqual(expected);
          await expect(large).toHaveAttribute('alt', expected[0].alt);
          const largeSrc = (await large.getAttribute('src')) ?? '';
          expect(new URL(largeSrc, frontendUrl).searchParams.get('url')).toBe(expected[0].url);
          await expectWebp(request, pictures[1].src);
        });
      });

      await test.step('a Product without images shows the placeholder', async () => {
        await withServerPage(browser, `/products/${without.id}`, async (server) => {
          const view = storefront(server);
          await expect(view.main.locator('img')).toHaveCount(0);
          await expect(view.main.locator('[role="img"]')).toHaveCount(1);
          await expect(view.thumbnails).toHaveCount(0);
        });
      });

      await test.step('thumbnails toggle with Enter and Space and expose aria-pressed', async () => {
        const view = storefront(page);
        await openStorefront(page, detailsPath());
        await expect(view.thumbnails).toHaveCount(2);
        const [first, second] = [view.thumbnails.nth(0), view.thumbnails.nth(1)];
        const large = view.main.locator('.gallery-main img');
        await expect(first).toHaveAttribute('aria-pressed', 'true');
        await expect(second).toHaveAttribute('aria-pressed', 'false');
        await expect(large).toHaveAttribute('src', new RegExp(galleryImages[0].id));

        await tabTo(page, second);
        await page.keyboard.press('Enter');
        await expect(second).toHaveAttribute('aria-pressed', 'true');
        await expect(first).toHaveAttribute('aria-pressed', 'false');
        await expect(large).toHaveAttribute('src', new RegExp(galleryImages[1].id));

        await page.keyboard.press('Shift+Tab');
        await expect(first).toBeFocused();
        await page.keyboard.press('Space');
        await expect(first).toHaveAttribute('aria-pressed', 'true');
        await expect(second).toHaveAttribute('aria-pressed', 'false');
        await expect(large).toHaveAttribute('src', new RegExp(galleryImages[0].id));
      });
    });

  test('E2E-17-08 E2E-17-09 E2E-17-13 inactive, unpriced, unknown and malformed Product, category, page and other URLs answer one equal 404 page; ?page=1 redirects',
    { tag: ['@chrome-only', '@t17', '@t17-ui', '@regression'] }, async ({ page, request }) => {
      const view = storefront(page);
      const mark = token();
      const { category, products: [listed] } = await seedCategory(admin, 1);
      const inactive = await updateProduct(admin,
        await activeProduct(admin, medicineDraft(category.id, { name: `Inactive ${mark}` }), '90.00'), { active: false });
      const unpriced = await createProduct(admin, medicineDraft(category.id, { name: `Unpriced ${mark}` }));
      const hidden = await seedCategory(admin, 1);
      await updateCategory(admin, (await findCategory(admin, hidden.category.id))!, { active: false });

      await test.step('?page=1 redirects to the bare category URL', async () => {
        const response = await request.get(url('?page=1'), { maxRedirects: 0 });
        expect(response.status()).toBe(307);
        const location = response.headers()['location'];
        expect(location, 'a Location header').toBeDefined();
        expect(new URL(location, frontendUrl).href).toBe(`${frontendUrl}${url()}`);
      });

      await test.step('every hidden or malformed URL shows the same page', async () => {
        expect((await request.get(`/products/${listed.id}`)).status(), 'the lower-case URL of the same Product works').toBe(200);
        await openStorefront(page, `/products/${listed.id}`);
        await expect(view.heading).toHaveText(listed.name);

        const paths = [
          `/products/${inactive.id}`,
          `/products/${unpriced.id}`,
          `/products/${unknownId()}`,
          ...Object.values(malformedIds(listed.id)).map((id) => `/products/${id}`),
          `/categories/${hidden.category.id}`,
          `/categories/${unknownId()}`,
          `/categories/${malformedIds(category.id).text}`,
          `/categories/${malformedIds(category.id).upper}`,
          // Past the end of the two-page category, then page values that are not positive whole numbers.
          ...['3', '0', 'abc', '-1', '01', '2.0'].map((value) => url(`?page=${value}`)),
          ...['page=2', 'page=0', 'page=-1', 'page=abc', 'page=01', 'page=1.5', 'page=', 'page=2&page=3']
            .map((query) => `/categories/${category.id}?${query}`),
        ];
        const views: string[] = [];
        for (const path of paths) {
          expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
          await openStorefront(page, path, 404);
          await expect(view.notFoundTitle, path).toBeVisible();
          await expect(view.main.getByText(copyPattern(storefrontCopy.notFoundText)), path).toBeVisible();
          await expect(view.cards, path).toHaveCount(0);
          expect(await target(view.goHome), path).toBe(`${frontendUrl}/`);
          await expect(page.getByRole('banner'), `${path}: the store header stays`).toBeVisible();
          await expect(view.categoryNav, `${path}: the category bar stays`).toBeVisible();
          // Only the page's own content: the header's session-dependent links load after the first paint.
          views.push(JSON.stringify({
            content: normalizedText(await view.main.innerText()),
            title: await page.title(),
            description: await page.locator('meta[name="description"]').getAttribute('content'),
          }));
        }
        expect(new Set(views).size, 'every hidden or malformed URL shows the same page').toBe(1);
        expect(views[0]).not.toContain(listed.name);
      });

      await test.step('an unmatched URL keeps the store header Logo link home', async () => {
        for (const path of [`/products/${unknownId()}/x`, `/no-such-page-${token()}`]) {
          expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
          await openStorefront(page, path, 404);
          const logo = page.getByRole('banner').getByRole('link', { name: storefrontCopy.siteTitle, exact: true });
          expect(await target(logo), `${path}: the Logo link goes home`).toBe(`${frontendUrl}/`);
          await expect(view.notFoundTitle, path).toBeVisible();
          await expect(view.main.getByText(copyPattern(storefrontCopy.notFoundText)), path).toBeVisible();
        }
      });
    });

  test('E2E-17-12 E2E-18-15 markup in names, description and image text stays text on the category, Product and home offer card, with JavaScript on and in the server HTML',
    { tag: ['@chrome-only', '@t17', '@t18', '@regression'] }, async ({ browser, page, api }) => {
      // The home offers show at most five cards, so the injected Product must hold the only active Discount.
      await resetOffers(admin);
      const mark = token();
      const category = await createCategory(admin, `${injection.categoryName} ${mark}`);
      const product = await activeProduct(admin, medicineDraft(category.id, {
        name: `${injection.productName} ${mark}`, description: injection.description,
      }), '120.00');
      await uploaded(api, admin, product.id, validPng(), { altText: injection.altText });
      await discountApi(admin).create(discountDraft('PRODUCT', product.id));
      const categoryPath = `/categories/${category.id}`;
      const productPath = `/products/${product.id}`;
      // The meta description is the injected description with whitespace collapsed, shorter than 160.
      const injectedMetaDescription = normalizedText(injection.description);
      const view = storefront(page);
      const offers = homeOffers(page);
      const watch = watchForInjection(page);

      await test.step('with JavaScript on', async () => {
        await openStorefront(page, categoryPath);
        await page.waitForLoadState('load');
        await expect(view.heading).toContainText(category.name);
        await expect(view.cardLink(product.name)).toBeVisible();
        await expect(view.card(product.name).locator('img')).toHaveAttribute('alt', injection.altText);
        await expect(page).toHaveTitle(pageTitle(category.name));
        await expect(page.locator('meta[name="description"]'))
          .toHaveAttribute('content', `${category.name} at Medi Wish: ${productCount(1)}.`);
        await expectNoInjectedMarkup(page);
        await watch.assertInert();

        await view.cardLink(product.name).click();
        await expect(page).toHaveURL(`${frontendUrl}${productPath}`);
        await page.waitForLoadState('load');
        await expect(view.heading).toHaveText(product.name);
        await expect(view.breadcrumb.getByRole('link', { name: category.name, exact: true })).toBeVisible();
        await expect(view.main.locator('.gallery-main img')).toHaveAttribute('alt', injection.altText);
        await expect(view.about).toContainText('<img src=x onerror="window.__t17=2">');
        await expect(view.about).toContainText('Second line <b>bold</b>');
        await expect(page).toHaveTitle(pageTitle(product.name));
        await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', injectedMetaDescription);
        await view.main.locator('.gallery-main img').hover();
        await expectNoInjectedMarkup(page);
        await watch.assertInert();

        await openStorefront(page, '/');
        await expect(offers.nameLinks).toHaveText([product.name]);
        await expect(offers.cards.locator('img')).toHaveAttribute('alt', injection.altText);
        await expect(offers.section.locator('script')).toHaveCount(0);
        await expectNoInjectedMarkup(page);
        await watch.assertInert();
      });

      await test.step('escaped in the server HTML', async () => {
        const listing = await serverHtml(browser, categoryPath);
        expect(listing.status).toBe(200);
        expect(listing.title).toBe(pageTitle(category.name));
        expect(listing.metaDescription).toBe(`${category.name} at Medi Wish: ${productCount(1)}.`);
        expect(listing.h1).toHaveLength(1);
        expect(listing.h1[0]).toContain(category.name);
        expect(listing.cardNames).toContain(product.name);
        for (const markup of rawInjectedMarkup) expect(listing.html, `raw ${markup} in category HTML`).not.toContain(markup);

        const details = await serverHtml(browser, productPath);
        expect(details.status).toBe(200);
        expect(details.title).toBe(pageTitle(product.name));
        expect(details.metaDescription).toBe(injectedMetaDescription);
        expect(details.h1).toEqual([product.name]);
        expect(details.mainText).toContain('<img src=x onerror="window.__t17=2">');
        expect(details.mainText).toContain('Second line <b>bold</b>');
        for (const markup of rawInjectedMarkup) expect(details.html, `raw ${markup} in details HTML`).not.toContain(markup);

        const home = await serverHtml(browser, '/');
        expect(home.status).toBe(200);
        expect(home.offerCardNames).toEqual([product.name]);
        for (const markup of rawInjectedMarkup) expect(home.html, `raw ${markup} in home HTML`).not.toContain(markup);

        await withServerPage(browser, categoryPath, async (server) => {
          await expect(storefront(server).card(product.name).locator('img')).toHaveAttribute('alt', injection.altText);
          await expectNoInjectedMarkup(server);
        });
        await withServerPage(browser, productPath, async (server) => {
          const shown = storefront(server);
          await expect(shown.breadcrumb.getByRole('link', { name: category.name, exact: true })).toHaveCount(1);
          await expect(shown.main.locator('.gallery-main img')).toHaveAttribute('alt', injection.altText);
          await expectNoInjectedMarkup(server);
        });
        await withServerPage(browser, '/', async (server) => {
          await expect(homeOffers(server).cards.locator('img')).toHaveAttribute('alt', injection.altText);
          await expectNoInjectedMarkup(server);
        });
      });
    });

  test('E2E-17-11 E2E-17-16 E2E-18-15 server HTML of home, category and Product holds no staff field, and a signed-in Customer sees the same Product page as a guest',
    { tag: ['@chrome-only', '@t17', '@t18', '@regression', '@cross-03-17'] }, async ({ browser, page }) => {
      await resetOffers(admin);
      const { category, products: [product] } = await seedCategory(admin, 1, { overrides: { requireValidation: true } });
      const discount = await discountApi(admin).create(discountDraft('PRODUCT', product.id));
      const path = `/products/${product.id}`;

      await test.step('no staff field in the served HTML', async () => {
        for (const served of ['/', `/categories/${category.id}`, path]) {
          const html = await serverHtml(browser, served);
          expect(html.status).toBe(200);
          if (served === '/') expect(html.offerCardNames, 'home serves the offer').toEqual([product.name]);
          else if (served === path) expect(html.h1).toEqual([product.name]);
          else expect(html.cardNames).toEqual([product.name]);
          for (const key of staffKeys) expect(html.html, `${key} in ${served}`).not.toMatch(key);
          expect(html.html, `the Discount id in ${served}`).not.toContain(discount.id);
        }
      });

      await test.step('a signed-in Customer and a guest see the same Product page', async () => {
        const customer = syntheticCustomer();
        await register(page, customer);
        await openStorefront(page, path);
        const signedIn = storefront(page);
        await expect(signedIn.heading).toHaveText(product.name);
        const account = page.getByRole('banner').getByRole('link', { name: customer.username, exact: true });
        await expect(account, 'the header shows the username (client-side)').toBeVisible();
        const signedInText = await mainText(page);
        expect(signedInText).not.toContain(customer.username);

        const guestContext = await browser.newContext({ baseURL: frontendUrl });
        try {
          const guestPage = await guestContext.newPage();
          await openStorefront(guestPage, path);
          await expect(storefront(guestPage).heading).toHaveText(product.name);
          await expect(guestPage.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
          await expect(guestPage.getByText(customer.username)).toHaveCount(0);
          expect(await mainText(guestPage), 'the session changes nothing inside main').toBe(signedInText);
        } finally {
          await guestContext.close();
        }

        await account.click();
        await expect(page).toHaveURL('/account');
      });
    });

  test('E2E-17-19 Tab reaches the bar, the cards and the pager in order with an unclipped focus ring; named navs, one h1, image text and 44 px targets',
    { tag: ['@t17', '@t17-ui'] }, async ({ page }) => {
      const view = storefront(page);

      await test.step('Tab order with visible focus on both category pages', async () => {
        await openStorefront(page, url());
        await expect(view.cards).toHaveCount(storefrontPageSize);
        const barLinks = await view.categoryNavLinks.count();
        expect(barLinks).toBeGreaterThan(0);
        expectStorefrontOrder(await tabUntilPager(page), barLinks, storefrontPageSize, storefrontCopy.next);

        await openStorefront(page, url('?page=2'));
        await expect(view.cards).toHaveCount(1);
        expectStorefrontOrder(await tabUntilPager(page), barLinks, 1, storefrontCopy.previous);
      });

      await test.step('named navs, one h1 and image alt text', async () => {
        for (const path of storePaths()) {
          await openStorefront(page, path);
          await expect(page.locator('h1'), `one h1 on ${path}`).toHaveCount(1);
          await expect(view.categoryNav, `Categories nav on ${path}`).toHaveCount(1);
          const alts = await page.locator('img').evaluateAll((images) => images.map((image) => image.getAttribute('alt')));
          for (const alt of alts) expect(alt?.trim() ?? '', `non-empty img alt on ${path}`).not.toBe('');
        }
        await openStorefront(page, url());
        await expect(view.pagination).toHaveCount(1);
        await openStorefront(page, detailsPath());
        await expect(view.breadcrumb).toHaveCount(1);
        await expect(view.main.locator('img').first()).toBeVisible();
      });

      await test.step('every link and button is at least 44 px tall', async () => {
        await openStorefront(page, '/');
        await expectTallTargets([view.categoryNav, view.homeCategories]);
        for (const path of ['/categories', url(), url('?page=2'), detailsPath()]) {
          await openStorefront(page, path);
          await expectTallTargets([view.categoryNav, view.main]);
        }
      });
    });

  test('E2E-17-20 home, categories, a category and a Product fit at 375 and 1280 px and only the category bar scrolls',
    { tag: ['@t17', '@t17-ui'] }, async ({ page }) => {
      // Two long names make the bar overflow.
      for (let index = 0; index < 2; index++) {
        await seedCategory(admin, 1, { name: `A11y Scroll ${token()} ${'Wide '.repeat(10)}${index}` });
      }
      const view = storefront(page);
      const viewports = [
        { narrow: true, width: 375, height: 812 },
        { narrow: false, width: 1280, height: 800 },
      ];
      for (const viewport of viewports) {
        await test.step(`${viewport.width}×${viewport.height}`, async () => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          for (const path of storePaths()) {
            await openStorefront(page, path);
            await expect(view.main).toBeVisible();
            const widths = await page.evaluate(() => ({
              scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
            }));
            expect(widths.scroll, `no horizontal page scroll on ${path}`).toBeLessThanOrEqual(widths.inner);
            const scrollers = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
              .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)
                && element.scrollWidth > element.clientWidth + 1 && !element.matches('.catnav .container'))
              .map((element) => `${element.tagName.toLowerCase()}.${element.className}`));
            expect(scrollers, `only the category bar scrolls horizontally on ${path}`).toEqual([]);
            if (viewport.narrow) {
              const bar = page.locator('.catnav .container');
              const scroll = await bar.evaluate((element) => {
                element.scrollLeft = element.scrollWidth;
                const links = element.querySelectorAll('a');
                return {
                  overflowX: getComputedStyle(element).overflowX,
                  available: element.clientWidth,
                  content: element.scrollWidth,
                  left: element.scrollLeft,
                  lastLinkRight: links[links.length - 1].getBoundingClientRect().right,
                  barRight: element.getBoundingClientRect().right,
                };
              });
              expect(['auto', 'scroll'], `category bar overflow mode on ${path}`).toContain(scroll.overflowX);
              expect(scroll.content, `category bar content overflows on ${path}`).toBeGreaterThan(scroll.available + 1);
              expect(scroll.left, `category bar moves horizontally on ${path}`).toBeGreaterThan(0);
              expect(scroll.lastLinkRight, `last category bar link is reachable on ${path}`)
                .toBeLessThanOrEqual(scroll.barRight + 1);
            }
          }

          await openStorefront(page, url());
          await expect(view.cards).toHaveCount(storefrontPageSize);
          const boxes = (await Promise.all((await view.cards.all()).map((card) => card.boundingBox())))
            .filter((box): box is NonNullable<typeof box> => box !== null);
          const top = Math.min(...boxes.map((box) => box.y));
          const columns = new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x)));
          if (viewport.narrow) expect(columns.size).toBe(2);
          else expect(columns.size).toBeGreaterThanOrEqual(4);
        });
      }
    });
});

/** A second `next start` from the same build: first against a closed API port, then a stand-in answering NOT_FOUND. */
test.describe('an API outage', () => {
  test.describe.configure({ mode: 'serial' });
  const outageOrigin = `http://127.0.0.1:${outageSitePort}`;
  let server: Awaited<ReturnType<typeof startStorefront>> | undefined;
  let apiAdapter: Server | undefined;

  async function stopServer() {
    const running = server;
    server = undefined;
    await running?.stop();
  }

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    server = await startStorefront(outageSitePort, 'http://127.0.0.1:9');
  });

  test.afterAll(async () => {
    test.setTimeout(30_000);
    try {
      await stopServer();
    } finally {
      const adapter = apiAdapter;
      if (adapter) {
        await new Promise<void>((resolve, reject) => adapter.close((error) => error ? reject(error) : resolve()));
        apiAdapter = undefined;
      }
    }
  });

  /** Opens `pathname` on the outage server and returns the document status. */
  async function openOutage(page: Page, pathname: string): Promise<number> {
    const response = await page.goto(`${outageOrigin}${pathname}`);
    expect(response, `a response for ${pathname}`).not.toBeNull();
    return response!.status();
  }

  async function expectErrorPage(page: Page): Promise<void> {
    const view = storefront(page);
    await expect(view.errorTitle).toBeVisible();
    await expect(view.main.getByText(copyPattern(storefrontCopy.errorText))).toBeVisible();
    await expect(view.tryAgain).toBeVisible();
    await expect(view.notFoundTitle).toHaveCount(0);
    await expect(view.emptyTitle).toHaveCount(0);
    await expect(view.main.getByText(storefrontCopy.noCategories, { exact: true })).toHaveCount(0);
  }

  test('E2E-17-21 /categories, a category and a Product answer 5xx with the error page while the API is down, and /categories also when the list answers NOT_FOUND',
    { tag: ['@chrome-only', '@t17', '@t17-ui', '@regression'] }, async ({ page }) => {
      await test.step('the API is down', async () => {
        for (const pathname of ['/categories', `/categories/${unknownId()}`, `/products/${unknownId()}`]) {
          expect(await openOutage(page, pathname), 'an outage is a server error').toBeGreaterThanOrEqual(500);
          await expectErrorPage(page);
          await expect(storefront(page).main).not.toContainText(/digest|ECONNREFUSED|fetch failed|127\.0\.0\.1:9/);
        }
      });

      await test.step('a missing category list is an error, not an empty store', async () => {
        await stopServer();
        const requestId = '17000000-0000-4000-8000-000000000021';
        let categoryRequests = 0;
        apiAdapter = createServer((request, response) => {
          if (request.url === '/api/categories') categoryRequests += 1;
          response.writeHead(404, { 'Content-Type': 'application/json', 'X-Request-ID': requestId });
          response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId }));
        });
        apiAdapter.listen(0, '127.0.0.1');
        await once(apiAdapter, 'listening');
        const address = apiAdapter.address();
        if (!address || typeof address === 'string') throw new Error('The catalog API adapter did not bind a TCP port');
        server = await startStorefront(outageSitePort, `http://127.0.0.1:${address.port}`);
        categoryRequests = 0;
        expect(await openOutage(page, '/categories'), 'an absent category collection is a server error')
          .toBeGreaterThanOrEqual(500);
        expect(categoryRequests, 'the production page reached the controlled category API').toBeGreaterThan(0);
        await expectErrorPage(page);
        await expect(storefront(page).main)
          .not.toContainText(/digest|NOT_FOUND|Public category list|17000000-0000-4000-8000-000000000021/);
      });
    });
});
