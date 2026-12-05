import type { Page } from '@playwright/test';
import {
  createCategory, createProduct, expect, getProduct, openProduct, productEditor, productList, staffContext, test, token,
} from './catalogSupport';
import {
  downloadFrom, exportCopy, exportDialog, exportFileName, fileRows, STORED_HEADERS, type ExportFormat,
} from './catalogExportSupport';
import {
  asRecords, createF4, discountSnapshot, expect20, expectDerivedMatchesList, exportedFile, f4Ids, f4Keys, listedByMark,
  priceSnapshot, rebuild, tamper,
} from './catalogExportDerivedSupport';
import {
  expectTiles, importCopy, importPage, openImport, previewFile, syntheticMedicine,
} from './catalogImportSupport';
import { signedInAdmin, signedInModerator } from './support';

/**
 * Ticket 22.01 derived columns on the staff pages in the real browser against the real test API (browser test plan
 * §5.4, E2E-2201-20 … 25). Each test signs in through the page, creates its data through the API, opens
 * `/staff/products` and applies the search `mark`. The positive control is the dialog's new hint text or a downloaded
 * file with the 20-column header.
 */

const tags = (task: string, ...extra: string[]) => ({ tag: ['@t2201', `@t2201-${task}`, ...extra] });

/** Opens the Products page, applies the search `mark` and waits until the table shows `count` rows. */
async function openMarked(page: Page, mark: string, count: number): Promise<void> {
  const list = productList(page);
  await page.goto('/staff/products');
  await expect(list.rows.first()).toBeVisible();
  await list.search.fill(mark);
  await list.apply.click();
  await expect(list.rows).toHaveCount(count);
}

/** Opens the export dialog, picks `format` and returns the one downloaded file, parsed. */
async function downloadExport(page: Page, format: ExportFormat) {
  const exporter = exportDialog(page);
  await exporter.open.click();
  await expect(exporter.dialog).toBeVisible();
  if (format === 'xlsx') await exporter.xlsx.check();
  const file = await downloadFrom(page, () => exporter.download.click());
  expect(file.fileName).toMatch(exportFileName);
  expect(file.fileName.endsWith(`.${format}`)).toBe(true);
  const parsed = fileRows(file.bytes, format);
  expect20(parsed);
  return { ...file, ...parsed };
}

test('E2E-2201-20 smoke: an Admin downloads a CSV with derived columns from the Products page',
  tags('T7', '@smoke'), async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const exporter = exportDialog(page);
    await openMarked(page, f4.mark, 7);

    await exporter.open.click();
    await expect(exporter.dialog).toContainText(exportCopy.scope(7));
    await expect(exporter.hint).toHaveText(exportCopy.hint);
    await expect(exporter.csv).toBeChecked();
    const file = await downloadFrom(page, () => exporter.download.click());
    expect(file.fileName).toMatch(exportFileName);
    expect(file.fileName.endsWith('.csv')).toBe(true);
    const parsed = fileRows(file.bytes, 'csv');
    expect20(parsed);
    expectDerivedMatchesList(parsed, await listedByMark(admin, f4.mark));
    await expect(exporter.downloaded).toHaveText(exportCopy.done);
  });

test('E2E-2201-21 a Moderator downloads an XLSX with the same values', tags('T5'), async ({ page, actors }) => {
  await signedInModerator(page);
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const f4 = await createF4(admin);
  await openMarked(page, f4.mark, 7);

  const file = await downloadExport(page, 'xlsx');
  const fromAdmin = await exportedFile(admin, 'xlsx', { q: f4.mark });
  expect(file.rows).toEqual(fromAdmin.rows);
  expectDerivedMatchesList(file, await listedByMark(moderator, f4.mark));
});

test('E2E-2201-22 the dialog says the file has derived prices, also at phone width', tags('T3'),
  async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const mark = token();
    const category = await createCategory(admin, `Derived hint ${mark}`);
    await createProduct(admin, syntheticMedicine(category.id, { name: `Derived hint ${mark}` }));
    const exporter = exportDialog(page);
    await openMarked(page, mark, 1);

    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();
    await expect(exporter.hint).toHaveText(exportCopy.hint);
    await expect(page.getByText('Exports catalog fields only; no customer or order data.')).toHaveCount(0);
    await exporter.cancel.click();
    await expect(exporter.dialog).toBeHidden();

    await page.setViewportSize({ width: 360, height: 740 });
    await openMarked(page, mark, 1);
    await exporter.open.click();
    await expect(exporter.dialog).toBeVisible();
    await expect(exporter.hint).toHaveText(exportCopy.hint);
    await expect(exporter.hint).toBeInViewport({ ratio: 1 });
    await expect(exporter.download).toBeInViewport({ ratio: 1 });
  });

test('E2E-2201-23 full journey: export on the page, edit derived cells, import on the page; no price or Discount changes',
  tags('T5', '@security', '@cross-21-2201'), async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a } = f4.products;
    const products = f4Keys.map((key) => f4.products[key]);
    await openMarked(page, f4.mark, 7);
    const file = await downloadExport(page, 'csv');
    const prices = await priceSnapshot(admin, products);
    const discounts = await discountSnapshot(admin, f4Ids(f4));

    const records = tamper(asRecords(file.header, file.rows), {
      [a.id]: {
        'derived.effectivePrice': '1.00', 'derived.discountSaving': '99.00', 'derived.discountKind': 'FLAT',
        description: `Changed ${f4.mark}`,
      },
    });
    const ui = importPage(page);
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
    expect(await priceSnapshot(admin, products)).toEqual({ ...prices, [a.id]: { ...prices[a.id], version: prices[a.id].version + 1 } });
    expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
  });

test('E2E-2201-24 a Moderator re-imports an untouched XLSX export: nothing changes, and neither note shows',
  tags('T6', '@regression'), async ({ page, actors }) => {
    await signedInModerator(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const products = f4Keys.map((key) => f4.products[key]);
    await openMarked(page, f4.mark, 7);
    const file = await downloadExport(page, 'xlsx');
    const prices = await priceSnapshot(admin, products);
    const discounts = await discountSnapshot(admin, f4Ids(f4));

    const ui = importPage(page);
    await openImport(page);
    await previewFile(page, file.fileName, file.bytes);
    await expectTiles(page, 0, 0, 0);
    await expect(page.getByText(importCopy.unchanged(7), { exact: true })).toBeVisible();
    await expect(ui.notice).toHaveCount(0);
    // Meaningful only after the 20-column control above: no derived cell differs, so no note.
    await expect(ui.derivedNote).toHaveCount(0);
    await expect(page.getByText(importCopy.nothingToImport, { exact: true })).toBeVisible();
    await expect(ui.importButton).toBeDisabled();
    expect(await priceSnapshot(admin, products)).toEqual(prices);
    expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
  });

test('E2E-2201-25 the Import page tells staff about edited derived cells, with the count, and only then', tags('T5'),
  async ({ page, actors, browser }) => {
    await signedInModerator(page);
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a, b } = f4.products;
    const exported = await exportedFile(await actors('moderator'), 'csv', { q: f4.mark });
    const records = asRecords(exported.header, exported.rows);
    const ui = importPage(page);
    await openImport(page);

    await test.step('1. one row with an edited derived price, another with an edited selling price', async () => {
      // On different rows, so a backend that counted the Moderator's price edit as a derived edit would show 2.
      const bytes = rebuild('csv', exported.header,
        tamper(records, { [a.id]: { 'derived.effectivePrice': '1.00' }, [b.id]: { sellingPrice: '99.00' } }));
      await previewFile(page, `derived-one-${f4.mark}.csv`, bytes);
      await expect(ui.derivedNote).toHaveText(importCopy.derivedNotice(1));
      await expect(ui.notice).toHaveText(importCopy.moderatorNotice(1));
      await expect(ui.derivedNote).not.toHaveAttribute('role', 'alert');
      await expect(ui.derivedNote.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " alert ")]'))
        .toHaveCount(0);
    });

    const twoRows = tamper(records, {
      [a.id]: { 'derived.discountSaving': '0.01' },
      [b.id]: { 'derived.discountSaving': '0.01' },
    });
    await test.step('2. two rows with an edited derived saving', async () => {
      await previewFile(page, `derived-two-${f4.mark}.csv`, rebuild('csv', exported.header, twoRows));
      await expect(ui.derivedNote).toHaveText(importCopy.derivedNotice(2));
      await expect(ui.notice).toHaveCount(0);
    });

    await test.step('3. the untouched export', async () => {
      await previewFile(page, `derived-untouched-${f4.mark}.csv`, exported.bytes);
      await expect(page.getByText(importCopy.unchanged(7), { exact: true })).toBeVisible();
      await expect(ui.derivedNote).toHaveCount(0);
    });

    await test.step('4. a 15-column file on the template header', async () => {
      const recordA = records.filter((record) => record.id === a.id);
      await previewFile(page, `template-${f4.mark}.csv`, rebuild('csv', STORED_HEADERS, recordA));
      await expect(page.getByText(importCopy.unchanged(1), { exact: true })).toBeVisible();
      await expect(ui.derivedNote).toHaveCount(0);
    });

    await test.step('5. an Admin imports the two-row file with one real edit; the note stays with the result', async () => {
      const staff = await staffContext(browser, 'admin');
      try {
        const adminUi = importPage(staff.page);
        const bytes = rebuild('csv', exported.header, tamper(twoRows, { [a.id]: { description: `Changed ${f4.mark}` } }));
        await openImport(staff.page);
        await previewFile(staff.page, `derived-apply-${f4.mark}.csv`, bytes);
        await expectTiles(staff.page, 0, 1, 0);
        await expect(adminUi.derivedNote).toHaveText(importCopy.derivedNotice(2));
        await expect(adminUi.importButton).toHaveText(importCopy.importRows(1));
        await adminUi.importButton.click();
        await expect(adminUi.result).toHaveText(importCopy.success(0, 1));
        await expect(adminUi.derivedNote).toHaveText(importCopy.derivedNotice(2));
      } finally {
        await staff.context.close();
      }
      expect(await getProduct(admin, a.id)).toMatchObject({
        description: `Changed ${f4.mark}`, sellingPrice: '100.00', mrp: '120.00', effectivePrice: '90.00',
      });
    });
  });
