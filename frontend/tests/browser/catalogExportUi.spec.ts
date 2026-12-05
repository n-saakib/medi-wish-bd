import { randomUUID } from 'node:crypto';
import type { Locator, Page, Request, Route } from '@playwright/test';
import {
  activeProduct, createCategory, createProduct, equipmentDraft, expect, medicineDraft, productList, tabTo, test, token, copy,
} from './catalogSupport';
import {
  createF3, demote, downloadFrom, exportCopy, exportDialog, exportFile, exportFileName, HEADERS, parseCsv, parseXlsx, rowsOf,
} from './catalogExportSupport';
import { signedInAdmin, signedInModerator } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 22 export from the staff Products page in the real browser against the real test API (browser test plan
 * §4.2, E2E-22-20 … E2E-22-29). Every test's positive control is the **Export** button, which does not exist until
 * the feature is built.
 */

const isExport = (url: URL) => url.pathname === '/api/staff/products/export';

/** Every export request the page sends (CORS preflights left out). */
function exportRequests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(apiUrl) && isExport(new URL(request.url())) && request.method() !== 'OPTIONS') {
      seen.push(request);
    }
  });
  return seen;
}

/** Opens the Products page and waits for the table. */
async function openProducts(page: Page): Promise<void> {
  await page.goto('/staff/products');
  await expect(productList(page).rows.first()).toBeVisible();
}

/** Applies the category filter and waits until the table shows `count` rows. */
async function filterByCategory(page: Page, name: string, count: number): Promise<void> {
  const list = productList(page);
  await list.category.selectOption({ label: name });
  await list.apply.click();
  await expect(list.rows).toHaveCount(count);
}

/** Answers each export GET after `delayMs`; preflights pass straight through. */
async function delayExports(page: Page, delayMs: number): Promise<void> {
  await page.route(isExport, async (route) => {
    if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.continue();
  });
}

async function expectTarget(target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box, label).not.toBeNull();
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

test('E2E-22-20 smoke: an Admin downloads the filtered catalog as CSV from the Products page',
  { tag: ['@t22', '@t22-T7', '@smoke'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category, a, b, c } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    await openProducts(page);
    await expect(exporter.open).toBeEnabled();
    await filterByCategory(page, category.name, 3);

    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();
    await expect(exporter.dialog).toContainText(exportCopy.scope(3));
    await expect(exporter.csv).toBeChecked();
    const file = await downloadFrom(page, () => exporter.download.click());
    expect(file.fileName).toMatch(/^medi-wish-catalog-\d{8}\.csv$/);
    const [header, ...rows] = parseCsv(file.bytes);
    expect(header).toEqual(HEADERS);
    expect(rows.map((row) => row[0])).toEqual([a.id, b.id, c.id]);
    await expect(exporter.dialog).toBeHidden();
    await expect(exporter.downloaded).toHaveText(exportCopy.done);
  });

test('E2E-22-21 keyboard only: export as Excel with focus inside the dialog and back on Export',
  { tag: ['@t22', '@t22-T7'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    const requests = exportRequests(page);
    await openProducts(page);
    await filterByCategory(page, category.name, 3);
    await expect(exporter.open).toBeEnabled();

    await tabTo(page, exporter.open);
    await page.keyboard.press('Enter');
    await expect(exporter.dialog).toBeVisible();
    await expect.poll(() => exporter.dialog.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
    await tabTo(page, exporter.csv);
    await page.keyboard.press('ArrowDown');
    await expect(exporter.xlsx).toBeChecked();
    await tabTo(page, exporter.download);
    const file = await downloadFrom(page, () => page.keyboard.press('Enter'));
    expect(file.fileName).toMatch(/^medi-wish-catalog-\d{8}\.xlsx$/);
    expect(parseXlsx(file.bytes).rows[0]).toEqual(HEADERS);
    await expect(exporter.dialog).toBeHidden();
    await expect(exporter.open).toBeFocused();
    expect(requests).toHaveLength(1);

    await page.keyboard.press('Enter');
    await expect(exporter.dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(exporter.dialog).toBeHidden();
    await expect(exporter.open).toBeFocused();
    expect(requests).toHaveLength(1);
  });

test('E2E-22-22 the dialog has names, roles, 44 px targets and a busy state', { tag: ['@t22', '@t22-T7'] },
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    await openProducts(page);
    await filterByCategory(page, category.name, 3);
    await expect(exporter.open).toBeVisible();
    await expectTarget(exporter.open, 'Export');

    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();
    await expect(exporter.format).toBeVisible();
    await expect(exporter.format.getByRole('radio')).toHaveCount(2);
    await expectTarget(exporter.csv.locator('xpath=ancestor::label'), 'CSV card');
    await expectTarget(exporter.xlsx.locator('xpath=ancestor::label'), 'Excel card');
    await expectTarget(exporter.download, 'Download export');
    await expectTarget(exporter.cancel, 'Cancel');
    await expect(exporter.dialog).toContainText(exportCopy.hint);

    await delayExports(page, 1_000);
    await downloadFrom(page, async () => {
      await exporter.download.click();
      await expect(exporter.preparing).toHaveText(exportCopy.preparing);
      await expect(exporter.cancel).toBeDisabled();
    });
    await expect(exporter.dialog).toBeHidden();
  });

test('E2E-22-23 the Products page and the export dialog fit phone and desktop widths', { tag: ['@t22', '@t22-T7'] },
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Export layout ${token()}`);
    await createProduct(admin, medicineDraft(category.id, { name: `Layout export ${token()}` }));
    const exporter = exportDialog(page);
    for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      const size = `${viewport.width}×${viewport.height}`;
      await page.setViewportSize(viewport);
      await openProducts(page);
      await expect(exporter.open, size).toBeVisible();
      await expect(page.getByRole('link', { name: 'New product' }).first(), size).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), size)
        .toBe(0);

      await exporter.open.click();
      await expect(exporter.dialog, size).toBeVisible();
      const box = await exporter.dialog.boundingBox();
      expect(box, size).not.toBeNull();
      expect(box!.x, size).toBeGreaterThanOrEqual(0);
      expect(box!.y, size).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, size).toBeLessThanOrEqual(viewport.width);
      expect(box!.y + box!.height, size).toBeLessThanOrEqual(viewport.height);
      for (const control of [exporter.csv, exporter.xlsx, exporter.download, exporter.cancel]) {
        await expect(control, size).toBeVisible();
        await expect(control, size).toBeInViewport();
      }
      await exporter.cancel.click();
      await expect(exporter.dialog, size).toBeHidden();
    }
  });

test('E2E-22-24 the export uses the applied filters and the chosen format', { tag: ['@t22', '@t22-T3'] },
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const mark = token();
    const first = await createCategory(admin, `Export applied ${mark}`);
    const second = await createCategory(admin, `Export other ${mark}`);
    const match = await createProduct(admin, medicineDraft(first.id, { name: `Applied ${mark} needs price` }));
    await activeProduct(admin, medicineDraft(first.id, { name: `Applied ${mark} active` }), '40.00');
    await createProduct(admin, equipmentDraft(second.id, { name: `Elsewhere ${mark} needs price` }));
    const exporter = exportDialog(page);
    const list = productList(page);
    await openProducts(page);
    await expect(exporter.open).toBeEnabled();

    await list.search.fill(`Applied ${mark}`);
    await list.status.selectOption({ label: 'Needs price (not purchasable)' });
    await list.apply.click();
    await expect(list.rows).toHaveCount(1);
    await expect(list.row(match.name)).toBeVisible();
    await list.search.fill(`Unapplied ${token()}`);

    await exporter.open.click();
    await expect(exporter.dialog).toContainText(exportCopy.scope(1));
    await exporter.xlsx.check();
    const requested = page.waitForRequest((request) => isExport(new URL(request.url())) && request.method() === 'GET');
    const file = await downloadFrom(page, () => exporter.download.click());
    const url = new URL((await requested).url());
    expect(url.searchParams.get('format')).toBe('xlsx');
    expect(url.searchParams.get('q')).toBe(`Applied ${mark}`);
    expect(url.searchParams.get('status')).toBe('NEEDS_PRICE');
    for (const absent of ['page', 'size', 'categoryId']) expect(url.searchParams.has(absent), absent).toBe(false);
    expect(file.fileName).toMatch(/^medi-wish-catalog-\d{8}\.xlsx$/);
    const [header, ...rows] = parseXlsx(file.bytes).rows;
    expect(header).toEqual(HEADERS);
    expect(rows.map((row) => row[0])).toEqual([match.id]);
  });

test('E2E-22-25 a Moderator exports from the page and gets the Admin API file', { tag: ['@t22', '@t22-T3'] },
  async ({ page, actors }) => {
    await signedInModerator(page);
    const admin = await actors('admin');
    const { category } = await createF3(admin);
    const exporter = exportDialog(page);
    await openProducts(page);
    await expect(exporter.open).toBeVisible();
    await filterByCategory(page, category.name, 3);

    await exporter.open.click();
    const file = await downloadFrom(page, () => exporter.download.click());
    expect(file.fileName).toMatch(exportFileName);
    const fromAdmin = await exportFile(admin, 'csv', { categoryId: category.id });
    expect(fromAdmin.status()).toBe(200);
    const { header, rows } = await rowsOf(fromAdmin, 'csv');
    expect(header).toEqual(HEADERS);
    expect(parseCsv(file.bytes)).toEqual([header, ...rows]);
  });

test('E2E-22-26 Export is disabled when nothing matches, and Cancel sends nothing', { tag: ['@t22', '@t22-T3'] },
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    const list = productList(page);
    const requests = exportRequests(page);
    await openProducts(page);
    await filterByCategory(page, category.name, 3);
    await expect(exporter.open).toBeEnabled();

    await list.search.fill(`Nothing ${token()}`);
    await list.apply.click();
    await expect(page.getByText(copy.noMatches)).toBeVisible();
    await expect(exporter.open).toBeDisabled();
    await list.search.fill('');
    await list.apply.click();
    await expect(list.rows).toHaveCount(3);
    await expect(exporter.open).toBeEnabled();

    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();
    await exporter.cancel.click();
    await expect(exporter.dialog).toBeHidden();
    expect(requests).toEqual([]);
  });

test('E2E-22-27 one click sends one request and saves one file', { tag: ['@t22', '@t22-T3'] }, async ({ page, actors }) => {
  await signedInAdmin(page);
  const { category } = await createF3(await actors('admin'));
  const exporter = exportDialog(page);
  const requests = exportRequests(page);
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await openProducts(page);
  await filterByCategory(page, category.name, 3);
  await expect(exporter.open).toBeEnabled();

  await delayExports(page, 1_500);
  await exporter.open.click();
  const file = await downloadFrom(page, async () => {
    await exporter.download.click();
    // A plain second click would wait for the disabled button; `force` sends it at once.
    await exporter.download.click({ force: true });
    await expect(exporter.download).toBeDisabled();
    await expect(exporter.download).toHaveText(exportCopy.preparing);
  });
  await expect(exporter.dialog).toBeHidden();
  expect(requests).toHaveLength(1);
  expect(downloads).toBe(1);
  expect(parseCsv(file.bytes)[0]).toEqual(HEADERS);
});

test('E2E-22-28 a refused export tells the user and saves nothing', { tag: ['@t22', '@t22-T6', '@security', '@cross-08-22'] },
  async ({ page, actors }) => {
    const user = await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    await openProducts(page);
    await filterByCategory(page, category.name, 3);
    await expect(exporter.open).toBeEnabled();
    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();

    demote(user.username);
    await exporter.download.click();
    await expect(exporter.alert).toHaveText(exportCopy.accessDenied);
    await page.waitForTimeout(2_000);
    expect(downloads).toBe(0);
    await expect(exporter.dialog).toBeVisible();
    await expect(exporter.download).toBeEnabled();
    await expect(exporter.download).toHaveText(exportCopy.download);
  });

test('E2E-22-29 a failed export shows the generic error and can be retried', { tag: ['@t22', '@t22-T6'] },
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    await openProducts(page);
    await filterByCategory(page, category.name, 3);
    await expect(exporter.open).toBeEnabled();

    // Fail the first export GET once and pass every later request (and the preflight) through. Unrouting inside the
    // handler races Playwright's own route handling, so a flag is used instead. Without the CORS headers the browser
    // would report a network failure instead of the 500.
    let failed = false;
    const failOnce = async (route: Route) => {
      if (failed || route.request().method() !== 'GET') { await route.continue(); return; }
      failed = true;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': frontendUrl, 'Access-Control-Allow-Credentials': 'true' },
        body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'x', requestId: randomUUID() }),
      });
    };
    await page.route(isExport, failOnce);

    await exporter.open.click();
    await exporter.download.click();
    await expect(exporter.alert).toHaveText(exportCopy.genericError);
    expect(downloads).toBe(0);
    await expect(exporter.dialog).toBeVisible();

    const file = await downloadFrom(page, () => exporter.download.click());
    expect(file.fileName).toMatch(/^medi-wish-catalog-\d{8}\.csv$/);
    expect(parseCsv(file.bytes)[0]).toEqual(HEADERS);
    await expect(exporter.dialog).toBeHidden();
    expect(downloads).toBe(1);
  });
