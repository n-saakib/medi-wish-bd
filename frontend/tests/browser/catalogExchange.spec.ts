import { readFile } from 'node:fs/promises';
import type { Locator, Page, Request } from '@playwright/test';
import {
  activeProduct, createCategory, expect, getProduct, openProduct, productEditor, productList, tabTo, test, token,
  type ApiActor, type Category, type Product,
} from './catalogSupport';
import {
  asRecords, createF4, discountSnapshot, expect20, expectDerivedMatchesList, f4Expected, f4Ids, f4Keys, listedByMark,
  priceSnapshot, rebuild, tamper,
} from './catalogExportDerivedSupport';
import {
  derivedOf, downloadFrom, exportCopy, exportDialog, exportFileName, fileRows, type ExportFormat,
} from './catalogExportSupport';
import { csv, importHeader, type ImportColumn, type ImportRow } from './catalogImportFixtures';
import {
  catalogImportRow, expectTiles, freshRow, importCopy, importCounts, importPage, importRoutes, newEquipmentRow,
  newMedicineRow, onlyProduct, openImport, previewFile, productsNamed, sessionTables, syntheticMedicine, twoNew,
} from './catalogImportSupport';
import { publicPrice } from './discountSupport';
import { openStorefront, publicApi, storefront, taka } from './storefrontSupport';
import { signedInAdmin, signedInModerator, unauthorizedLine } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * The catalog file exchange in the real browser against the real test API: export from the staff Products page,
 * import on `/staff/products/import`. Routes are intercepted only to delay a request or to lose a real response after
 * the server answered it.
 */

const importPaths: string[] = [importRoutes.preview, importRoutes.apply];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

async function expectTarget(target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box, label).not.toBeNull();
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

/** Opens the Products page and applies the search `mark`, which must leave `count` rows. */
async function openMarked(page: Page, mark: string, count: number): Promise<void> {
  const list = productList(page);
  await page.goto('/staff/products');
  await expect(list.rows.first()).toBeVisible();
  await list.search.fill(mark);
  await list.apply.click();
  await expect(list.rows).toHaveCount(count);
}

/** Opens the export dialog, picks `format` and returns the one downloaded file, parsed, with all 20 columns. */
async function downloadExport(page: Page, format: ExportFormat) {
  const exporter = exportDialog(page);
  await exporter.open.click();
  await expect(exporter.dialog).toBeVisible();
  await exporter[format].check();
  const file = await downloadFrom(page, () => exporter.download.click());
  expect(file.fileName).toMatch(exportFileName);
  expect(file.fileName.endsWith(`.${format}`)).toBe(true);
  const parsed = fileRows(file.bytes, format);
  expect20(parsed);
  await expect(exporter.dialog).toBeHidden();
  return { ...file, ...parsed };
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
 * A six-row file: one valid create row, then rows 3–7 with one problem each (row 7 has two). Returns the file, the
 * name cells and the expected problem lines (row, product, column).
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
 * Asserts the problems table lines: Row and Product exactly, and a Problem cell `{column}: {reason}` with the template
 * column name exactly, or just `{reason}` when the problem has no column; the reason is readable text.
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

test('E2E-22-21 keyboard only: an Admin exports the applied filter as Excel with derived prices; focus returns to Export',
  { tag: ['@t22', '@smoke'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a, b, d, e, g } = f4.products;
    const exporter = exportDialog(page);
    const requests = exportRequests(page);
    const list = productList(page);

    // The applied filter leaves the five active Products; the search typed afterwards is never applied.
    await openMarked(page, f4.mark, 7);
    await list.status.selectOption({ label: 'Active' });
    await list.apply.click();
    await expect(list.rows).toHaveCount(5);
    await list.search.fill(`Unapplied ${token()}`);
    await expect(exporter.open).toBeEnabled();
    await expectTarget(exporter.open, 'Export');

    await tabTo(page, exporter.open);
    await page.keyboard.press('Enter');
    await expect(exporter.dialog).toBeVisible();
    await expect.poll(() => exporter.dialog.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
    await expect(exporter.csv).toBeChecked();
    await expect(exporter.dialog).toContainText(exportCopy.scope(5));
    await expect(exporter.hint).toHaveText(exportCopy.hint);
    await expect(exporter.format).toBeVisible();
    await expect(exporter.format.getByRole('radio')).toHaveCount(2);
    await expectTarget(exporter.csv.locator('xpath=ancestor::label'), 'CSV card');
    await expectTarget(exporter.xlsx.locator('xpath=ancestor::label'), 'Excel card');
    await expectTarget(exporter.download, 'Download export');
    await expectTarget(exporter.cancel, 'Cancel');
    await tabTo(page, exporter.csv);
    await page.keyboard.press('ArrowDown');
    await expect(exporter.xlsx).toBeChecked();
    await tabTo(page, exporter.download);
    const requested = page.waitForRequest((request) => isExport(new URL(request.url())) && request.method() === 'GET');
    const file = await downloadFrom(page, () => page.keyboard.press('Enter'));

    const url = new URL((await requested).url());
    expect(url.searchParams.get('format')).toBe('xlsx');
    expect(url.searchParams.get('q')).toBe(f4.mark);
    expect(url.searchParams.get('status')).toBe('ACTIVE');
    for (const absent of ['page', 'size', 'categoryId']) expect(url.searchParams.has(absent), absent).toBe(false);
    expect(file.fileName).toMatch(exportFileName);
    expect(file.fileName.endsWith('.xlsx')).toBe(true);
    const parsed = fileRows(file.bytes, 'xlsx');
    expect20(parsed);
    expect(parsed.rows.map((row) => row[0])).toEqual([a.id, b.id, d.id, e.id, g.id]);
    expectDerivedMatchesList(parsed, await listedByMark(admin, f4.mark, { status: 'ACTIVE' }));
    expect(derivedOf(parsed.byId.get(a.id)!), 'the discounted row').toEqual(f4Expected.a);

    await expect(exporter.dialog).toBeHidden();
    await expect(exporter.open).toBeFocused();
    await expect(exporter.downloaded).toHaveText(exportCopy.done);
    expect(requests).toHaveLength(1);

    await page.keyboard.press('Enter');
    await expect(exporter.dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(exporter.dialog).toBeHidden();
    await expect(exporter.open).toBeFocused();
    expect(requests).toHaveLength(1);
  });

test('E2E-2201-23 an exported file imports unchanged, and edited derived cells change no price or Discount',
  { tag: ['@t21', '@t22'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a } = f4.products;
    const products = f4Keys.map((key) => f4.products[key]);
    await openMarked(page, f4.mark, 7);
    const untouched = await downloadExport(page, 'xlsx');
    const file = await downloadExport(page, 'csv');
    const prices = await priceSnapshot(admin, products);
    const discounts = await discountSnapshot(admin, f4Ids(f4));
    const ui = importPage(page);

    await test.step('the untouched XLSX changes nothing and shows neither note', async () => {
      await openImport(page);
      await previewFile(page, untouched.fileName, untouched.bytes);
      await expectTiles(page, 0, 0, 0);
      await expect(ui.problems).toHaveCount(0);
      await expect(page.getByText(importCopy.unchanged(7), { exact: true })).toBeVisible();
      await expect(ui.notice).toHaveCount(0);
      // The next step is the positive control: the same page shows the note for an edited derived cell.
      await expect(ui.derivedNote).toHaveCount(0);
      await expect(page.getByText(importCopy.nothingToImport, { exact: true })).toBeVisible();
      await expect(ui.importButton).toBeDisabled();
      expect(await priceSnapshot(admin, products)).toEqual(prices);
      expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
    });

    await test.step('the CSV with edited derived cells and a new description changes only the description', async () => {
      const records = tamper(asRecords(file.header, file.rows), {
        [a.id]: {
          'derived.effectivePrice': '1.00', 'derived.discountSaving': '99.00', 'derived.discountKind': 'FLAT',
          description: `Changed ${f4.mark}`,
        },
      });
      await openImport(page);
      await previewFile(page, `derived-${f4.mark}.csv`, rebuild('csv', file.header, records));
      await expectTiles(page, 0, 1, 0);
      await expect(ui.derivedNote).toHaveText(importCopy.derivedNotice(1));
      await expect(ui.importButton).toHaveText(importCopy.importRows(1));
      await ui.importButton.click();
      await expect(ui.result).toHaveText(importCopy.success(0, 1));

      const editor = productEditor(page);
      await openProduct(page, a);
      await expect(editor.sellingPrice).toHaveValue('100.00');
      await expect(editor.mrp).toHaveValue('120.00');
      expect(await priceSnapshot(admin, products))
        .toEqual({ ...prices, [a.id]: { ...prices[a.id], version: prices[a.id].version + 1 } });
      expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
    });
  });

test('E2E-21-16 a Moderator downloads the template and imports a CSV; prices in it are not applied',
  { tag: ['@t21', '@smoke'] }, async ({ page, actors, api }) => {
    const admin = await actors('admin');
    const { mark, category, p1 } = await standardFixtures(admin);
    const renamed = `Renamed P1 ${mark}`;
    const newName = `Priced by moderator ${mark}`;
    const equipmentName = `Smoke equipment ${mark}`;

    await signedInModerator(page);
    const errors = collectErrors(page);
    const traffic = importTraffic(page);
    const ui = importPage(page);
    await openImport(page);

    await test.step('the page offers one file choice and the template', async () => {
      const fileInputs = page.locator('input[type=file]');
      await expect(ui.heading).toBeVisible();
      await expect(main(page).getByText(importCopy.lead, { exact: true })).toBeVisible();
      await expect(ui.choose).toHaveCount(1);
      await expect(ui.choose).toBeEnabled();
      await expect(main(page).getByText(importCopy.limits)).toBeVisible();
      await expect(fileInputs).toHaveCount(1);
      await expect(fileInputs).toHaveAttribute('accept', '.csv,.xlsx');
      // No Export card and no Recent imports card.
      await expect(main(page).getByText(/export/i)).toHaveCount(0);
      await expect(main(page).getByText(/recent imports/i)).toHaveCount(0);
      await expect(ui.remove).toHaveCount(0);
      await expect(ui.importButton).toHaveCount(0);

      await expect(ui.template).toHaveAttribute('href', '/catalog-import-template.csv');
      await expect(ui.template).toHaveAttribute('download');
      const [download] = await Promise.all([page.waitForEvent('download'), ui.template.click()]);
      expect(download.suggestedFilename()).toBe('catalog-import-template.csv');
      const template = await readFile(await download.path(), 'utf8');
      // One header line of the 15 template columns in template order; a leading BOM and one line end are allowed.
      expect(template.replace(/^\uFEFF/, '').replace(/\r?\n$/, '')).toBe(importHeader.join(','));
    });

    await test.step('a file without new prices gets no price notice', async () => {
      const blank = csv([...twoNew(category.name, `Blank ${mark}`).rows,
        await freshRow(admin, p1.id, { name: renamed, sellingPrice: '', mrp: '' })]);
      await previewFile(page, `blank-${mark}.csv`, blank);
      await expectTiles(page, 2, 1, 0);
      await expect(ui.problems).toHaveCount(0);
      await expect(ui.notice).toHaveCount(0);
      await expect(main(page).getByText(importCopy.moderatorNotice(0))).toHaveCount(0);
    });

    await test.step('a priced file is imported without its prices, and the Moderator is told', async () => {
      const priced = csv([
        newMedicineRow(category.name, { name: newName, sellingPrice: '5.00' }),
        newEquipmentRow(category.name, { name: equipmentName }),
        await freshRow(admin, p1.id, { name: renamed, sellingPrice: '1.00', mrp: '2.00' }),
      ]);
      const from = traffic.requests.length;
      await previewFile(page, `prices-${mark}.csv`, priced);
      await expect(ui.fileName(`prices-${mark}.csv`)).toBeVisible();
      await expect(ui.remove).toBeVisible();
      await expectTiles(page, 2, 1, 0);
      await expect(ui.notice).toHaveText(importCopy.moderatorNotice(2));
      await importRows(page, 3, 2, 1);
      await expect(ui.fileName(`prices-${mark}.csv`)).toHaveCount(0);
      await expect(ui.choose).toBeEnabled();
      expect(await traffic.count(importRoutes.preview, from)).toBe(1);
      expect(await traffic.count(importRoutes.apply, from)).toBe(1);
    });

    await page.goto('/staff/products');
    const list = productList(page);
    await list.search.fill(mark);
    await list.apply.click();
    for (const name of [newName, equipmentName]) await expect(list.row(name)).toContainText('Needs price');
    await expect(list.row(renamed)).toContainText('৳100.00');
    await expect(list.row(p1.name)).toHaveCount(0);

    const created = await onlyProduct(admin, newName);
    expect(created).toMatchObject({ status: 'NEEDS_PRICE', sellingPrice: null, mrp: null, active: false });
    expect((await onlyProduct(admin, equipmentName)).status).toBe('NEEDS_PRICE');
    expect(await getProduct(admin, p1.id))
      .toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00', status: 'ACTIVE' });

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

test('E2E-21-18 problems are listed and Import is blocked; the corrected file imports',
  { tag: ['@t21', '@chrome-only'] }, async ({ page, actors }) => {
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

test('E2E-21-23 a double click and a lost response import once',
  { tag: ['@t21', '@chrome-only'] }, async ({ page, actors, api }) => {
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

test('E2E-21-25 the Import page works with a keyboard and at 375 and 1280 px',
  { tag: ['@t21'] }, async ({ page, actors }) => {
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

        // A file with problems: the table has column headers, Import is disabled, Remove is reachable.
        const bad = problemFile(category, mark);
        await tabTo(page, ui.choose);
        await chooseWithKeyboard(page, `keys-problems-${mark}.csv`, bad.buffer, 'text/csv');
        await expectTiles(page, 1, 0, 5);
        // The problem lines themselves are checked in E2E-21-18.
        await expect(ui.problems.getByRole('columnheader')).toHaveText(['Row', 'Product', 'Problem']);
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
