import { readFile } from 'node:fs/promises';
import type { Locator, Page, Request } from '@playwright/test';
import {
  activeProduct, createCategory, expect, getProduct, openProduct, productEditor, productList, staffContext, tabTo, test,
  token, type ApiActor, type Category, type Product,
} from './catalogSupport';
import {
  csv, importHeader, macroWorkbook, manyRows, xlsx, zipBomb, type ImportColumn, type ImportRow,
} from './catalogImportFixtures';
import {
  catalogImportRow, chooseFresh, expectTiles, freshRow, importCopy, importCounts, importMessages, importPage,
  importRoutes, newEquipmentRow, newMedicineRow, onlyProduct, openImport, previewFile, productsNamed, sessionTables,
  syntheticMedicine, twoNew,
} from './catalogImportSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft, publicPrice } from './discountSupport';
import { openStorefront, publicApi, storefront, taka } from './storefrontSupport';
import { register, signedInAdmin, signedInModerator, syntheticCustomer, unauthorizedLine } from './support';
import { apiUrl, checkedTarget, psql, tableFingerprints } from './testApi';

/**
 * Ticket 21 Import page in the real browser against the real test API (E2E plan §3.3, E2E-21-14 … 23 and 25). Routes
 * are intercepted only to delay a request or to lose a real response after the server answered it.
 */

const importPath = '/staff/products/import';
const importPaths: string[] = [importRoutes.preview, importRoutes.apply];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The console line Chromium writes for an API answer with this status (the API sends no reason phrase). */
function failedLine(path: string, status: number): string {
  return `${path} Failed to load resource: the server responded with a status of ${status} ()`;
}

/** The console line Chromium writes for a request whose response was lost (`route.abort('failed')`). */
function abortedLine(path: string): string {
  return `${path} Failed to load resource: net::ERR_FAILED`;
}

/**
 * Collects uncaught page errors and console errors as `path text`. A 401 line is always allowed (test access tokens
 * live 10 s, so a 401 followed by a silent retry can appear at any time); a test names any other expected line.
 */
function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const { url } = message.location();
    const path = url ? new URL(url).pathname : '';
    const line = `${path} ${message.text()}`.trim();
    if (line !== unauthorizedLine(path)) errors.push(line);
  });
  return {
    expectNone(allowed: readonly string[] = []): void {
      expect(errors.filter((line) => !allowed.includes(line))).toEqual([]);
    },
  };
}

/** Every request the page sends to the two import routes, in order (CORS preflights included). */
function importTraffic(page: Page) {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(apiUrl) && importPaths.includes(new URL(request.url()).pathname)) requests.push(request);
  });
  return {
    requests,
    /**
     * Import requests to `path` from index `from` on, counted by their outcome: a 401 (followed by the client's silent
     * retry) is left out; an answered or a lost request counts.
     */
    async count(path: string, from = 0): Promise<number> {
      let count = 0;
      for (const request of requests.slice(from)) {
        if (request.method() !== 'POST' || new URL(request.url()).pathname !== path) continue;
        if ((await request.response())?.status() !== 401) count += 1;
      }
      return count;
    },
  };
}

/** The value of the plain multipart part `id` in a request body, independent of the boundary the browser chose. */
function idPart(body: Buffer | null): string | null {
  if (!body) return null;
  return /Content-Disposition: form-data; name="id"\r\n\r\n([^\r\n]*)\r\n/.exec(body.toString('latin1'))?.[1] ?? null;
}

const main = (page: Page) => page.getByRole('main');
const alertWith = (page: Page, text: string) => main(page).getByRole('alert').filter({ hasText: text });

/** The standard fixtures: an active Category and `P1`, an active Medicine priced 100.00 with MRP 120.00. */
async function standardFixtures(admin: ApiActor): Promise<{ mark: string; category: Category; p1: Product }> {
  const mark = token();
  const category = await createCategory(admin, `Import care ${mark}`);
  const p1 = await activeProduct(admin, syntheticMedicine(category.id, { name: `Import P1 ${mark}` }), '100.00',
    '120.00');
  return { mark, category, p1 };
}

/** Presses the enabled "Import {n} rows" ("Import 1 row") button and waits for the focused success message. */
async function importRows(page: Page, rows: number, created: number, updated: number): Promise<void> {
  const ui = importPage(page);
  await expect(ui.importButton).toHaveText(importCopy.importRows(rows));
  await expect(ui.importButton).toBeEnabled();
  await ui.importButton.click();
  await expect(ui.result).toHaveText(importCopy.success(created, updated));
  await expect(ui.result).toBeFocused();
}

/** One expected problems-table line: Row, Product and the template column the problem names (null for none). */
type ProblemLine = [string, string, ImportColumn | null];

/**
 * The six-row file of E2E-21-05: one valid create row, then rows 3–7 with one problem each (row 7 has two). Returns
 * the file, the name cells and the expected problem lines (row, product, column).
 */
function problemFile(category: Category, mark: string) {
  const longName = `Long ${mark} `.padEnd(161, 'x');
  const names = [`Valid ${mark}`, `No unit ${mark}`, `No generic ${mark}`, `Dosage equipment ${mark}`,
    `Unknown category ${mark}`, longName];
  const rows: ImportRow[] = [
    newMedicineRow(category.name, { name: names[0] }),
    newEquipmentRow(category.name, { name: names[1], saleUnit: '' }),
    newMedicineRow(category.name, { name: names[2], genericName: '' }),
    newEquipmentRow(category.name, { name: names[3], dosageForm: 'Tablet 5 mg' }),
    newEquipmentRow(`Missing category ${mark}`, { name: names[4] }),
    newMedicineRow(category.name, { name: longName, requireValidation: 'yes' }),
  ];
  const lines: ProblemLine[] = [
    ['3', names[1], 'saleUnit'], ['4', names[2], 'genericName'], ['5', names[3], 'dosageForm'],
    ['6', names[4], 'category'], ['7', longName.slice(0, 160), 'name'],
    ['7', longName.slice(0, 160), 'requireValidation'],
  ];
  return { buffer: csv(rows), names, lines };
}

/**
 * Asserts the problems table lines: Row and Product exactly, and a Problem cell `{column}: {reason}` (plan T3) with the
 * template column name exactly, or just `{reason}` when the problem has no column; the reason is readable text.
 */
async function expectProblemLines(page: Page, lines: readonly ProblemLine[]): Promise<void> {
  const table = importPage(page).problems;
  await expect(table.getByRole('columnheader')).toHaveText(['Row', 'Product', 'Problem']);
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(lines.length);
  for (const [index, [rowNumber, product, column]] of lines.entries()) {
    const cells = rows.nth(index).getByRole('cell');
    await expect(cells).toHaveCount(3);
    await expect(cells.nth(0)).toHaveText(rowNumber);
    await expect(cells.nth(1)).toHaveText(product);
    const prefix = column === null ? '' : `${column}: `;
    await expect(cells.nth(2)).toHaveText(new RegExp(`^${prefix}\\S`));
    const reason = (await cells.nth(2).innerText()).trim().slice(prefix.length);
    expect(reason, 'a problem reason').not.toBe('');
    expect(reason, 'no raw problem code').not.toMatch(
      /REQUIRED|INVALID|FORMULA|UNKNOWN_\w+|DUPLICATE_ID|KIND_MISMATCH|STALE|PRICE_\w+|MRP_NEEDS_PRICE/);
  }
}

/** Row count of a table in this run's schema. */
function rowCount(table: 'discounts' | 'discount_changes'): number {
  return Number(psql(`SELECT count(*) FROM ${checkedTarget('rowCount')}.${table};`));
}

/** No horizontal scroll on the page itself. */
async function expectNoPageScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
    .toBe(true);
}

/** Every visible button, link, input and select of the page's main content is at least 44 px high. */
async function expectTallTargets(page: Page): Promise<void> {
  const small = await main(page).locator('button, a[href], input, select').evaluateAll((targets) => targets
    .filter((target) => target.getClientRects().length > 0)
    .map((target) => ({ html: target.outerHTML, height: target.getBoundingClientRect().height }))
    .filter(({ height }) => height < 44)
    .map(({ html, height }) => `${Math.round(height)}px ${html}`));
  expect(small).toEqual([]);
}

/** `target` has keyboard focus and shows the amber focus ring (the catalog pages' focus style). */
async function expectFocusRing(target: Locator): Promise<void> {
  await expect(target).toBeFocused();
  expect(await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, color: style.outlineColor, wide: parseFloat(style.outlineWidth) >= 2 };
  })).toEqual({ style: 'solid', color: 'rgb(227, 155, 46)', wide: true });
}

const interceptingChoosers = new WeakSet<Page>();

/**
 * Opens the file chooser from the focused control with Enter and chooses `name`. A standing listener keeps Playwright's
 * chooser interception on: toggling it off and on between back-to-back choosers drops about one chooser in twenty in
 * Chrome, even on a bare page.
 */
async function chooseWithKeyboard(page: Page, name: string, buffer: Buffer, mimeType: string): Promise<void> {
  if (!interceptingChoosers.has(page)) { page.on('filechooser', () => {}); interceptingChoosers.add(page); }
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await choosing).setFiles({ name, mimeType, buffer });
}

test('E2E-21-14 The Import page is reachable only by staff and offers the template',
  { tag: ['@t21', '@t21-T3'] }, async ({ page, browser }) => {
    const errors = collectErrors(page);
    const fileInputs = (target: Page) => target.locator('input[type=file]');

    await openImport(page);
    await expect(page).toHaveURL('/sign-in');
    await expect(importPage(page).choose).toHaveCount(0);
    await expect(fileInputs(page)).toHaveCount(0);
    expect((await page.request.get(importPath)).headers()['cache-control'], 'signed-out page').toBe('no-store');

    await register(page, syntheticCustomer());
    await openImport(page);
    await expect(page).toHaveURL('/account');
    await expect(importPage(page).choose).toHaveCount(0);
    await expect(fileInputs(page)).toHaveCount(0);
    errors.expectNone();

    const moderator = await staffContext(browser, 'moderator');
    try {
      const target = moderator.page;
      const moderatorErrors = collectErrors(target);
      const ui = importPage(target);
      await target.getByRole('link', { name: 'Products', exact: true }).click();
      await expect(target).toHaveURL('/staff/products');
      await main(target).getByRole('link', { name: 'Import', exact: true }).click();
      await expect(target).toHaveURL(importPath);
      await expect(ui.heading).toBeVisible();
      await expect(main(target).getByText(importCopy.lead, { exact: true })).toBeVisible();
      await expect(ui.choose).toHaveCount(1);
      await expect(ui.choose).toBeEnabled();
      await expect(main(target).getByText(importCopy.limits)).toBeVisible();
      await expect(fileInputs(target)).toHaveCount(1);
      await expect(fileInputs(target)).toHaveAttribute('accept', '.csv,.xlsx');
      // D11: no Export card (Ticket 22) and no Recent imports card.
      await expect(main(target).getByText(/export/i)).toHaveCount(0);
      await expect(main(target).getByText(/recent imports/i)).toHaveCount(0);
      await expect(ui.remove).toHaveCount(0);
      await expect(ui.importButton).toHaveCount(0);

      await expect(ui.template).toHaveAttribute('href', '/catalog-import-template.csv');
      await expect(ui.template).toHaveAttribute('download');
      const [download] = await Promise.all([target.waitForEvent('download'), ui.template.click()]);
      expect(download.suggestedFilename()).toBe('catalog-import-template.csv');
      const template = await readFile(await download.path(), 'utf8');
      // One header line of the 15 template columns in template order; a leading BOM and one line end are allowed.
      expect(template.replace(/^﻿/, '').replace(/\r?\n$/, '')).toBe(importHeader.join(','));

      expect((await target.request.get(importPath)).headers()['cache-control'], 'staff page').toBe('no-store');
      moderatorErrors.expectNone();
    } finally {
      await moderator.context.close();
    }
  });

test('E2E-21-15 Unsuitable files are stopped in the browser',
  { tag: ['@t21', '@t21-T3'] }, async ({ page }) => {
    await signedInModerator(page);
    const errors = collectErrors(page);
    const traffic = importTraffic(page);
    const ui = importPage(page);
    await openImport(page);
    await expect(ui.heading).toBeVisible();

    const header = csv([]);
    const tooLarge = Buffer.concat([header, Buffer.alloc(3_145_729 - header.length, 'a')]);
    expect(tooLarge.length).toBe(3_145_729);
    const choices: [string, Buffer, string][] = [
      ['a.pdf', Buffer.from('%PDF-1.7 synthetic'), 'application/pdf'],
      ['a.xlsm', xlsx([]), 'application/vnd.ms-excel.sheet.macroEnabled.12'],
      ['a.csv', Buffer.alloc(0), 'text/csv'],
      ['a.csv', tooLarge, 'text/csv'],
    ];
    for (const [name, buffer, mimeType] of choices) {
      await chooseFresh(page, name, buffer, mimeType);
      const alert = main(page).getByRole('alert');
      await expect(alert, name).toHaveCount(1);
      await expect(alert, name).toBeFocused();
      await expect(alert, name).toHaveText(/\S/);
      await expect(ui.choose, name).toBeEnabled();
      await expect(page.locator('.kpi'), name).toHaveCount(0);
      await expect(ui.importButton, name).toHaveCount(0);
    }
    expect(traffic.requests.map((request) => `${request.method()} ${request.url()}`)).toEqual([]);
    errors.expectNone();
  });

test('E2E-21-16 A Moderator imports a CSV from the page',
  { tag: ['@t21', '@t21-T5', '@smoke'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const { mark, category, p1 } = await standardFixtures(admin);
    const created = twoNew(category.name, `Smoke ${mark}`);
    const renamed = `Renamed P1 ${mark}`;
    const file = csv([...created.rows, await freshRow(admin, p1.id, { name: renamed, sellingPrice: '', mrp: '' })]);

    await signedInModerator(page);
    const errors = collectErrors(page);
    const traffic = importTraffic(page);
    const ui = importPage(page);
    await openImport(page);
    await previewFile(page, `smoke-${mark}.csv`, file);
    await expect(ui.fileName(`smoke-${mark}.csv`)).toBeVisible();
    await expect(ui.remove).toBeVisible();
    await expectTiles(page, 2, 1, 0);
    await expect(ui.problems).toHaveCount(0);
    await expect(ui.notice).toHaveCount(0);
    await expect(main(page).getByText(importCopy.moderatorNotice(0))).toHaveCount(0);

    await importRows(page, 3, 2, 1);
    await expect(ui.fileName(`smoke-${mark}.csv`)).toHaveCount(0);
    await expect(ui.choose).toBeEnabled();
    expect(await traffic.count(importRoutes.preview)).toBe(1);
    expect(await traffic.count(importRoutes.apply)).toBe(1);

    await page.goto('/staff/products');
    const list = productList(page);
    await list.search.fill(mark);
    await list.apply.click();
    for (const name of created.names) await expect(list.row(name)).toContainText('Needs price');
    await expect(list.row(renamed)).toContainText('৳100.00');
    await expect(list.row(p1.name)).toHaveCount(0);

    for (const name of created.names) expect((await onlyProduct(admin, name)).status).toBe('NEEDS_PRICE');
    const updated = await getProduct(admin, p1.id);
    expect(updated).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00', status: 'ACTIVE' });
    errors.expectNone();
  });

test('E2E-21-17 The page tells a Moderator that prices were not applied',
  { tag: ['@t21', '@t21-T5'] }, async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const { mark, category, p1 } = await standardFixtures(admin);
    const newName = `Priced by moderator ${mark}`;
    const renamed = `Renamed P1 ${mark}`;
    const file = xlsx([
      newMedicineRow(category.name, { name: newName, sellingPrice: '5.00' }),
      await freshRow(admin, p1.id, { name: renamed, sellingPrice: '1.00', mrp: '2.00' }),
    ]);

    await signedInModerator(page);
    const errors = collectErrors(page);
    const ui = importPage(page);
    await openImport(page);
    await previewFile(page, `prices-${mark}.xlsx`, file);
    await expectTiles(page, 1, 1, 0);
    await expect(ui.notice).toHaveText(importCopy.moderatorNotice(2));
    await importRows(page, 2, 1, 1);

    const created = await onlyProduct(admin, newName);
    expect(created).toMatchObject({ status: 'NEEDS_PRICE', sellingPrice: null, mrp: null, active: false });
    expect(await getProduct(admin, p1.id)).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00' });

    const editor = productEditor(page);
    await openProduct(page, created);
    await expect(editor.statusChip('Needs price')).toBeVisible();
    await expect(editor.sellingPrice).toHaveValue('');
    await expect(editor.mrp).toHaveValue('');
    await openProduct(page, { id: p1.id, name: renamed });
    await expect(editor.sellingPrice).toHaveValue('100.00');
    await expect(editor.mrp).toHaveValue('120.00');

    expect((await publicApi(api).product(created.id)).status()).toBe(404);
    // Fetched, not visited: Chrome would log the 404 page load as a console error.
    expect((await page.request.get(`/products/${created.id}`)).status()).toBe(404);
    await openStorefront(page, `/products/${p1.id}`);
    const view = storefront(page);
    await expect(view.heading).toHaveText(renamed);
    await expect(view.price).toHaveText([taka('100.00')]);
    expect((await publicPrice(api, p1.id)).price).toBe('100.00');
    errors.expectNone();
  });

test('E2E-21-18 Problems are listed and Import is blocked',
  { tag: ['@t21', '@t21-T5'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Import problems ${mark}`);
    const bad = problemFile(category, mark);

    await signedInAdmin(page);
    const errors = collectErrors(page);
    const ui = importPage(page);
    await openImport(page);
    await expect(ui.heading).toBeVisible();
    const fingerprints = tableFingerprints(sessionTables);
    const counts = importCounts();

    await previewFile(page, `problems-${mark}.csv`, bad.buffer);
    await expectTiles(page, 1, 0, 5);
    const problemsTile = ui.tile(importCopy.tiles.problems);
    await expect(problemsTile.root).toHaveClass(/is-alert/);
    await expect(problemsTile.root).toContainText(importCopy.tiles.problems);
    await expectProblemLines(page, bad.lines);
    await expect(ui.importButton).toBeDisabled();
    await expect(main(page).getByText(importCopy.fixFile, { exact: true })).toBeVisible();
    expect(tableFingerprints(sessionTables)).toEqual(fingerprints);
    expect(importCounts()).toEqual(counts);
    for (const name of bad.names.slice(0, 5)) expect(await productsNamed(admin, name)).toEqual([]);

    await ui.remove.click();
    await expect(ui.choose).toBeEnabled();
    await expect(ui.problems).toHaveCount(0);
    const fixed = Array.from({ length: 6 }, (_, index) => `Fixed ${mark} ${index + 1}`);
    await previewFile(page, `fixed-${mark}.csv`, csv(fixed.map((name, index) => (index % 2 === 0
      ? newMedicineRow(category.name, { name }) : newEquipmentRow(category.name, { name })))));
    await expectTiles(page, 6, 0, 0);
    await importRows(page, 6, 6, 0);
    for (const name of fixed) expect((await onlyProduct(admin, name)).status).toBe('NEEDS_PRICE');
    errors.expectNone();
  });

test('E2E-21-19 File-level refusals show a clear message',
  { tag: ['@t21', '@t21-T5'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Import refusals ${mark}`);
    const valid = newEquipmentRow(category.name, { name: `Refusal ${mark}` });

    await signedInAdmin(page);
    const errors = collectErrors(page);
    const ui = importPage(page);
    await openImport(page);
    await expect(ui.heading).toBeVisible();
    const counts = importCounts();

    const refusals: [string, Buffer, string][] = [
      ['missing-column.csv', csv([valid], { header: importHeader.filter((column) => column !== 'mrp') }),
        importMessages.IMPORT_COLUMNS_INVALID],
      ['too-many.csv', csv(manyRows(1_001, (index) => newEquipmentRow(category.name, { name: `Many ${mark} ${index}` }))),
        importMessages.IMPORT_TOO_MANY_ROWS],
      ['macro.xlsx', macroWorkbook([valid]), importMessages.IMPORT_FILE_INVALID],
      ['bomb.xlsx', zipBomb([valid]), importMessages.IMPORT_FILE_INVALID],
    ];
    for (const [name, buffer, message] of refusals) {
      await chooseFresh(page, name, buffer);
      await expect(alertWith(page, message), name).toHaveText(message);
      await expect(alertWith(page, message), name).toBeFocused();
      await expect(page.locator('.kpi'), name).toHaveCount(0);
      await expect(ui.importButton, name).toHaveCount(0);
    }
    expect(importCounts()).toEqual(counts);

    await chooseFresh(page, `valid-${mark}.csv`, csv([valid]));
    await expectTiles(page, 1, 0, 0);
    await expect(ui.importButton).toBeEnabled();
    errors.expectNone([failedLine(importRoutes.preview, 400)]);
  });

test('E2E-21-20 An Admin\'s XLSX prices and activates a Product that then sells',
  { tag: ['@t21', '@t21-T5', '@cross-17-21'] }, async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Import sells ${mark}`);
    const name = `Sells ${mark}`;
    const file = xlsx([newMedicineRow(category.name, { name, sellingPrice: '45.50', mrp: '50.00', active: 'true' })]);

    const user = await signedInAdmin(page);
    const errors = collectErrors(page);
    await openImport(page);
    await previewFile(page, `sells-${mark}.xlsx`, file);
    await expectTiles(page, 1, 0, 0);
    await expect(importPage(page).notice).toHaveCount(0);
    await importRows(page, 1, 1, 0);

    const created = await getProduct(admin, (await onlyProduct(admin, name)).id);
    expect(created).toMatchObject({ status: 'ACTIVE', active: true, sellingPrice: '45.50', mrp: '50.00' });
    expect(created.history.map(({ changeType, actorUsername }) => [changeType, actorUsername]))
      .toEqual([['ACTIVATED', user.username], ['PRICE_CHANGED', user.username], ['CREATED', user.username]]);

    const editor = productEditor(page);
    await openProduct(page, created);
    await expect(editor.statusChip('Active')).toBeVisible();
    await expect(editor.sellingPrice).toHaveValue('45.50');
    await expect(editor.mrp).toHaveValue('50.00');
    const history = editor.history.getByRole('listitem');
    await expect(history).toHaveCount(3);
    await expect(history.nth(0)).toContainText(`Activated by ${user.username}`);
    await expect(history.nth(1)).toContainText(`Price set to ৳45.50 (MRP ৳50.00) by ${user.username}`);
    await expect(history.nth(2)).toContainText(`Created by ${user.username}`);

    await openStorefront(page, `/products/${created.id}`);
    const view = storefront(page);
    await expect(view.heading).toHaveText(name);
    await expect(view.price).toHaveText([taka('45.50')]);
    await expect(view.mrpLabel).toHaveText([`MRP ${taka('50.00')}`]);
    expect(await publicPrice(api, created.id)).toMatchObject({ price: '45.50', mrp: '50.00', discount: null });
    errors.expectNone();
  });

test('E2E-21-21 An imported category move changes which Category Discount applies and never edits Discounts',
  { tag: ['@t21', '@t21-T5', '@cross-16-21'] }, async ({ page, actors, api }) => {
    assertAwayFromDhakaMidnight();
    const admin = await actors('admin');
    const mark = token();
    const discounted = await createCategory(admin, `Import discounted ${mark}`);
    const plain = await createCategory(admin, `Import plain ${mark}`);
    await discountApi(admin).create(discountDraft('CATEGORY', discounted.id, { kind: 'PERCENTAGE', value: '10' }));
    const p1 = await activeProduct(admin, syntheticMedicine(plain.id, { name: `Import P1 ${mark}` }), '100.00',
      '120.00');
    expect(await publicPrice(api, p1.id)).toMatchObject({ price: '100.00', discount: null });
    const file = csv([await freshRow(admin, p1.id, { name: p1.name, category: discounted.name, sellingPrice: '', mrp: '' })]);

    await signedInModerator(page);
    const errors = collectErrors(page);
    await openImport(page);
    const discounts = rowCount('discounts');
    const discountChanges = rowCount('discount_changes');
    await previewFile(page, `move-${mark}.csv`, file);
    await expectTiles(page, 0, 1, 0);
    await importRows(page, 1, 0, 1);

    expect((await getProduct(admin, p1.id)).categoryId).toBe(discounted.id);
    expect(await publicPrice(api, p1.id)).toMatchObject({
      price: '90.00', discount: { targetType: 'CATEGORY', kind: 'PERCENTAGE', value: '10' },
    });
    expect(rowCount('discounts')).toBe(discounts);
    expect(rowCount('discount_changes')).toBe(discountChanges);
    assertAwayFromDhakaMidnight();
    errors.expectNone();
  });

test('E2E-21-22 Uploading the same file again says it was already imported',
  { tag: ['@t21', '@t21-T5'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Import again ${mark}`);
    const created = twoNew(category.name, `Again ${mark}`);
    const file = csv(created.rows);

    await signedInAdmin(page);
    const errors = collectErrors(page);
    const ui = importPage(page);
    await openImport(page);
    await previewFile(page, `again-${mark}.csv`, file);
    await importRows(page, 2, 2, 0);
    const counts = importCounts();

    await previewFile(page, `again-${mark}.csv`, file);
    await expectTiles(page, 2, 0, 0);
    await ui.importButton.click();
    const alert = alertWith(page, importMessages.IMPORT_ALREADY_APPLIED);
    await expect(alert).toHaveText(importMessages.IMPORT_ALREADY_APPLIED);
    await expect(alert).toBeFocused();
    await expect(ui.result).toHaveCount(0);

    for (const name of created.names) await onlyProduct(admin, name);
    expect(importCounts()).toEqual(counts);
    errors.expectNone([failedLine(importRoutes.apply, 409)]);
  });

test('E2E-21-23 Double click and a lost response import once',
  { tag: ['@t21', '@t21-T6'] }, async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Import once ${mark}`);

    await signedInAdmin(page);
    const errors = collectErrors(page);
    const traffic = importTraffic(page);
    const ui = importPage(page);
    await openImport(page);

    await test.step('(a) a double click sends one apply request', async () => {
      const created = twoNew(category.name, `Double ${mark}`);
      const before = importCounts().catalogImports;
      const from = traffic.requests.length;
      await previewFile(page, `double-${mark}.csv`, csv(created.rows));
      await expect(ui.importButton).toBeEnabled();
      await ui.importButton.dblclick();
      await expect(ui.result).toHaveText(importCopy.success(2, 0));
      expect(await traffic.count(importRoutes.apply, from)).toBe(1);
      for (const name of created.names) await onlyProduct(admin, name);
      expect(importCounts().catalogImports).toBe(before + 1);
    });

    await test.step('(b) a lost response is retried with the same import id', async () => {
      const created = twoNew(category.name, `Lost ${mark}`);
      const name = `lost-${mark}.csv`;
      const file = csv(created.rows);
      const before = importCounts().catalogImports;
      const from = traffic.requests.length;
      const ids: (string | null)[] = [];
      let lost = false;
      const pattern = `${apiUrl}${importRoutes.apply}`;
      await page.route(pattern, async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.continue();
        const id = idPart(request.postDataBuffer());
        if (lost) {
          ids.push(id);
          return route.continue();
        }
        // Chromium drops a blob-backed file part from an intercepted body, so the first apply is sent from here with
        // the page's import id, token and origin and the same file; the server answers it and that answer is lost.
        const headers: Record<string, string> = {};
        for (const header of ['authorization', 'origin']) {
          const value = await request.headerValue(header);
          if (value) headers[header] = value;
        }
        const response = await api.post(pattern, {
          headers, multipart: { id: id ?? '', file: { name, mimeType: 'text/csv', buffer: file } },
        });
        // An expired token: the 401 is passed on, and the page's silent retry is intercepted again.
        if (response.status() === 401) {
          return route.fulfill({ status: 401, headers: response.headers(), body: await response.body() });
        }
        expect(response.status(), 'the first apply was answered').toBe(200);
        ids.push(id);
        lost = true;
        return route.abort('failed');
      });
      try {
        await previewFile(page, name, file);
        await ui.importButton.click();
        const tryAgain = main(page).getByRole('button', { name: importCopy.tryAgain, exact: true });
        await expect(tryAgain).toBeVisible();
        await expect(main(page).getByRole('alert')).toBeFocused();
        await expect(ui.result).toHaveCount(0);
        await tryAgain.click();
        await expect(ui.result).toHaveText(importCopy.success(2, 0));
        await expect(ui.result).toBeFocused();
      } finally {
        await page.unroute(pattern);
      }
      expect(await traffic.count(importRoutes.apply, from)).toBe(2);
      // The lost apply and the retry (and any silent retry after a 401) all carry the same import id.
      expect(ids.length).toBeGreaterThanOrEqual(2);
      expect(ids[0]).toMatch(uuid);
      expect(ids.every((id) => id === ids[0]), ids.join(', ')).toBe(true);
      for (const name of created.names) await onlyProduct(admin, name);
      expect(importCounts().catalogImports).toBe(before + 1);
      expect(catalogImportRow(ids[0]!)).toMatchObject({ created_count: 2, updated_count: 0 });
    });
    errors.expectNone([abortedLine(importRoutes.apply)]);
  });

test('E2E-21-25 The page works with a keyboard and on a phone',
  { tag: ['@t21', '@t21-T7'] }, async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Import keyboard ${token()}`);
    await signedInModerator(page);
    const errors = collectErrors(page);
    const ui = importPage(page);

    for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
      await test.step(`${viewport.width}×${viewport.height}`, async () => {
        const mark = token();
        await page.setViewportSize(viewport);
        await openImport(page);
        await expect(ui.heading).toBeVisible();
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await expectNoPageScroll(page);
        await expectTallTargets(page);

        // A valid file, chosen and imported with the keyboard; "Checking the file…" is a status while it is read.
        const created = twoNew(category.name, `Keys ${mark}`);
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        const previewPattern = `${apiUrl}${importRoutes.preview}`;
        await page.route(previewPattern, async (route) => {
          if (route.request().method() === 'POST') await held;
          await route.continue();
        });
        try {
          await tabTo(page, ui.choose);
          await expectFocusRing(ui.choose);
          await chooseWithKeyboard(page, `keys-${mark}.csv`, csv(created.rows), 'text/csv');
          await expect(page.getByRole('status').filter({ hasText: importCopy.checking })).toBeVisible();
          release();
          await expectTiles(page, 2, 0, 0);
        } finally {
          release();
          await page.unroute(previewPattern);
        }
        await expectNoPageScroll(page);
        await expectTallTargets(page);
        await tabTo(page, ui.remove);
        await expectFocusRing(ui.remove);
        await tabTo(page, ui.importButton);
        await expectFocusRing(ui.importButton);
        await page.keyboard.press('Enter');
        await expect(ui.result).toHaveText(importCopy.success(2, 0));
        await expect(ui.result).toBeFocused();
        for (const name of created.names) await onlyProduct(admin, name);

        // A refused file: its message is an alert.
        await tabTo(page, ui.choose);
        await chooseWithKeyboard(page, `keys-${mark}.pdf`, Buffer.from('%PDF-1.7 synthetic'), 'application/pdf');
        await expect(main(page).getByRole('alert')).toBeFocused();

        // E2E-21-18's file: the problems table has column headers, Import is disabled, Remove is reachable.
        const bad = problemFile(category, mark);
        await tabTo(page, ui.choose);
        await chooseWithKeyboard(page, `keys-problems-${mark}.csv`, bad.buffer, 'text/csv');
        await expectTiles(page, 1, 0, 5);
        await expectProblemLines(page, bad.lines);
        await expect(ui.importButton).toBeDisabled();
        await expectNoPageScroll(page);
        await expectTallTargets(page);
        await tabTo(page, ui.remove);
        await expectFocusRing(ui.remove);
        await page.keyboard.press('Enter');
        await expect(ui.choose).toBeEnabled();
        await expect(ui.problems).toHaveCount(0);
      });
    }
    errors.expectNone();
  });
