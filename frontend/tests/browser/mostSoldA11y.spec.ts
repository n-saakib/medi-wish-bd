import type { APIRequestContext } from '@playwright/test';
import { ApiActor, expect, staffContext, test, token, type Product } from './catalogSupport';
import { expectTargets, horizontalOverflow } from './cartSupport';
import { dateOffset } from './discountSupport';
import {
  awaitMostSoldRun, cleanupSales, closeDesk, homeMostSold, mostSoldCopy, mostSoldFailure, mostSoldProducts, openDesk, outrank,
  reportsMostSold, soldOnDay, soldPaid, stubMostSold, type SalesDesk,
} from './mostSoldSupport';
import { expectKeyboardOrder } from './profileSupport';
import { dhakaDay } from './refundSupport';
import { openReports } from './reportsSupport';
import { openStorefront, storefront } from './storefrontSupport';
import { apiUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 49 T7 accessibility and layout (E2E-49-48): the Most Sold section is labelled by its heading and follows the one
 * h1; each rank reads as text ("Rank #1"); Tab reaches each card's name link and then its Add button once, in order, with
 * the amber focus ring and 44 px targets; no horizontal overflow at 375, 768 and 1280 px with ten cards whose names are over
 * 60 characters, nor at 200 % text; and the Reports card has column headers with `scope="col"` and an in-card alert that
 * never takes focus. One shared fixture of ten ranked Products is only read by the tests.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the homepage row and
 * the Reports card do not exist.
 */
const t7 = { tag: ['@t49', '@t49-T7', '@a11y', '@compat'] };

let today: ReturnType<typeof dhakaDay>;
let http: APIRequestContext | undefined;
let desk: SalesDesk | undefined;
let products: Product[];

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(600_000);
  await waitUntilAwayFromDhakaMidnight();
  today = dhakaDay();
  http = await playwright.request.newContext({ baseURL: apiUrl });
  const admin = await ApiActor.open(http, 'admin');
  desk = await openDesk(http, admin);
  // Every name is over 60 characters (the label alone is 58, plus the index and a token).
  products = await mostSoldProducts(admin, `Accessibility ${token()} Most Sold Product with a long wrapping name`, 10);
  const when = soldOnDay(dateOffset(today.today, -1));
  const sales = products.map((product, index) => ({ product, units: 10 - index }));
  for (const sale of sales) await soldPaid(desk, sale.product, sale.units, when);
  await outrank(desk, sales, when);
  await awaitMostSoldRun();
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  try {
    if (desk) await cleanupSales(desk, products, today.today);
  } finally {
    try { if (desk) await closeDesk(desk); } finally { await http?.dispose(); }
  }
});

test('E2E-49-48 the section is labelled by its heading after the h1, and each rank reads as text', t7, async ({ page }) => {
  const view = storefront(page);
  const most = homeMostSold(page);
  await openStorefront(page, '/');
  await expect(most.cards).toHaveCount(10);
  expect(products.every((product) => product.name.length > 60), 'every fixture name is over 60 characters').toBe(true);

  await expect(page.locator('h1')).toHaveCount(1);
  const headings = await view.main.locator('h1, h2, h3, h4, h5, h6').evaluateAll((elements) =>
    elements.map((heading) => `${heading.tagName} ${heading.textContent?.trim()}`));
  expect(headings[0]).toBe('H1 Medi Wish');
  expect(headings.indexOf(`H2 ${mostSoldCopy.title}`), 'the Most Sold h2 follows the h1').toBeGreaterThan(0);
  expect(headings.filter((heading) => heading === `H2 ${mostSoldCopy.title}`)).toHaveLength(1);

  await expect(most.region).toHaveCount(1);
  const labelledBy = await most.section.getAttribute('aria-labelledby');
  expect(labelledBy, 'the section names itself by its heading').not.toBeNull();
  await expect(most.heading).toHaveAttribute('id', labelledBy!);

  await expect(most.ranks).toHaveCount(10);
  for (let index = 0; index < 10; index += 1) {
    await expect(most.ranks.nth(index), `rank ${index + 1} is text, not an image or a colour`).toHaveText(
      new RegExp(`^\\s*${mostSoldCopy.rank(index + 1).replace('Rank ', 'Rank\\s*')}\\s*$`));
  }
});

test('E2E-49-48 Tab reaches each card once, in order, with the focus ring; targets are 44 px; the page keeps its keyboard order',
  t7, async ({ page }) => {
    const most = homeMostSold(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openStorefront(page, '/');
    await expect(most.cards).toHaveCount(10);

    type Stop = { inRow: boolean; index: number; isName: boolean; isAdd: boolean; visibleFocus: boolean };
    const recorded: Stop[] = [];
    for (let presses = 0; presses < 200; presses += 1) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        const style = element ? getComputedStyle(element) : null;
        const card = element?.closest('section#most-sold article') ?? null;
        return {
          inRow: element?.closest('section#most-sold') != null,
          index: card ? Array.from(document.querySelectorAll('section#most-sold article')).indexOf(card) : -1,
          isName: element?.matches('a.name') ?? false,
          isAdd: (element?.matches('button') ?? false) && /^Add .+ to cart$/.test(element?.getAttribute('aria-label') ?? ''),
          visibleFocus: style !== null && style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 3
            && style.outlineColor === 'rgb(227, 155, 46)',
        };
      });
      recorded.push(stop);
      if (stop.inRow && stop.index === 9 && stop.isAdd) break;
    }
    const stops = recorded.filter((stop) => stop.inRow);
    expect(stops.map((stop) => [stop.index, stop.isName ? 'name' : stop.isAdd ? 'add' : 'other']),
      'each card once, in order: its name link, then its Add button').toEqual(
      Array.from({ length: 10 }, (_, index) => index).flatMap((index) => [[index, 'name'], [index, 'add']]));
    for (const stop of stops) expect(stop.visibleFocus, 'the amber focus ring on every Most Sold stop').toBe(true);

    const targets = await most.section.locator('a.name, button').all();
    expect(targets).toHaveLength(20);
    await expectTargets(targets);
    await expect(most.section.locator('input, select, textarea')).toHaveCount(0);

    await openStorefront(page, '/');
    // The header's Sign in link appears once the session check answers; arriving mid-walk it would shift every later stop.
    await expect(page.locator('header').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    await expectKeyboardOrder(page);
  });

for (const [width, columns] of [[375, 2], [768, 3], [1280, 5]] as const) {
  test(`E2E-49-48 ${width} px: ten cards with long names fit without horizontal scroll in ${columns} columns`, t7,
    async ({ page }) => {
      const most = homeMostSold(page);
      await page.setViewportSize({ width, height: 900 });
      await openStorefront(page, '/');
      await expect(most.cards).toHaveCount(10);
      expect(await horizontalOverflow(page)).toBe(0);
      const boxes = (await Promise.all((await most.cards.all()).map((card) => card.boundingBox())))
        .filter((box): box is NonNullable<typeof box> => box !== null);
      expect(boxes).toHaveLength(10);
      for (const box of boxes) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      const top = Math.min(...boxes.map((box) => box.y));
      expect(new Set(boxes.filter((box) => Math.abs(box.y - top) < 2).map((box) => Math.round(box.x))).size).toBe(columns);
    });
}

test('E2E-49-48 200 % text keeps the row inside the page at 375 and 1280 px', t7, async ({ page }) => {
  const most = homeMostSold(page);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await openStorefront(page, '/');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expect(most.cards).toHaveCount(10);
    expect(await horizontalOverflow(page), `200 % text at ${width} px`).toBe(0);
  }
});

test('E2E-49-48 the Reports card has scoped column headers, fits at 375 px, and its failure alert takes no focus',
  t7, async ({ browser }) => {
    test.setTimeout(240_000);
    const staff = await staffContext(browser, 'moderator');
    const page = staff.page;
    const card = reportsMostSold(page);
    try {
      await openReports(page);
      await expect(card.rows).toHaveCount(10);
      await expect(card.headers).toHaveText(mostSoldCopy.columns);
      for (const header of await card.headers.all()) await expect(header).toHaveAttribute('scope', 'col');
      await expect(card.section.locator('tbody th, tbody td')).not.toHaveCount(0);
      expect(await horizontalOverflow(page), 'Reports with ten rows at the default width').toBe(0);
      await page.setViewportSize({ width: 375, height: 900 });
      expect(await horizontalOverflow(page), 'Reports with ten rows at 375 px').toBe(0);

      await stubMostSold(page, () => mostSoldFailure(500, 'INTERNAL_ERROR'));
      await openReports(page);
      await expect(card.alert).toBeVisible();
      expect(await page.evaluate(() => document.activeElement?.closest('[role="alert"]') ?? null), 'the alert took no focus').toBeNull();
      await expectTargets([card.retry]);
      expect(await horizontalOverflow(page), 'the failed card at 375 px').toBe(0);
    } finally {
      await staff.context.close();
    }
  });
