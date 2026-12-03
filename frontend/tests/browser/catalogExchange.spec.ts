import { randomUUID } from 'node:crypto';
import {
  activeProduct, createCategory, createProduct, equipmentDraft, expect, medicineDraft, productList, test, token,
} from './catalogSupport';
import { createF3, downloadFrom, exportDialog, exportFile, HEADERS, rowsOf, type ExportFormat } from './catalogExportSupport';
import {
  applyImport, expectReport, expectTiles, importCopy, importPage, openImport, previewFile, previewImport,
} from './catalogImportSupport';
import { signedInAdmin } from './support';

/**
 * Tickets 21 + 22 together: a file the export just wrote imports again unchanged, in both formats and for both staff
 * roles (E2E-22-30, E2E-22-31), while text that starts like a formula is still refused on import (E2E-22-32).
 */
const exchange = (...extra: string[]) => ({ tag: ['@t21', '@t22', '@regression', ...extra] });
const formats: ExportFormat[] = ['csv', 'xlsx'];

test('E2E-22-30 an Admin exports a category from the Products page and the downloaded file imports unchanged',
  exchange('@smoke'), async ({ page, actors }) => {
    await signedInAdmin(page);
    const { category } = await createF3(await actors('admin'));
    const exporter = exportDialog(page);
    await page.goto('/staff/products');
    const list = productList(page);
    await list.category.selectOption({ label: category.name });
    await list.apply.click();
    await expect(list.rows).toHaveCount(3);
    await exporter.open.click();
    const file = await downloadFrom(page, () => exporter.download.click());

    await openImport(page);
    await previewFile(page, file.fileName, file.bytes);
    await expectTiles(page, 0, 0, 0);
    await expect(importPage(page).problems).toHaveCount(0);
    await expect(page.getByText(importCopy.unchanged(3), { exact: true })).toBeVisible();
  });

test('E2E-22-31 an exported CSV or XLSX reimports with every row unchanged for an Admin and a Moderator',
  exchange(), async ({ actors, request }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category } = await createF3(admin);
    const mark = token();
    const guarded = await activeProduct(admin, medicineDraft(category.id, {
      name: `'Delta নাপা ${mark}`, brandName: '＝Wide', description: '＠ home, line one\nline two',
    }), '25.00', '30.00');

    for (const actor of [admin, moderator]) {
      for (const format of formats) {
        const response = await exportFile(actor, format, { categoryId: category.id });
        expect(response.status()).toBe(200);
        const { header } = await rowsOf(response, format);
        expect(header).toEqual(HEADERS);
        const bytes = await response.body();
        const name = `exchange.${format}`;
        const unchanged = { rows: 4, created: 0, updated: 0, unchanged: 4, priceCellsIgnored: 0, problemRows: 0, problems: [] };
        await expectReport(await previewImport(request, actor, name, bytes), { ...unchanged, applied: false });
        await expectReport(await applyImport(request, actor, randomUUID(), name, bytes), { ...unchanged, applied: true });
      }
    }
    const after = await exportFile(admin, 'xlsx', { categoryId: category.id });
    const { byId } = await rowsOf(after, 'xlsx');
    const cell = (column: string) => byId.get(guarded.id)![HEADERS.indexOf(column)];
    expect(cell('name')).toBe(guarded.name);
    expect(cell('brandName')).toBe('＝Wide');
    expect(cell('version')).toBe(String(guarded.version));
  });

test('E2E-22-32 an exported value that starts like a formula is still refused on import', exchange(),
  async ({ actors, request }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Exchange formula ${token()}`);
    const name = `Dash gauze ${token()}`;
    await createProduct(admin, equipmentDraft(category.id, { name, description: '-for wounds' }));

    for (const format of formats) {
      const bytes = await (await exportFile(admin, format, { categoryId: category.id })).body();
      await expectReport(await previewImport(request, admin, `formula.${format}`, bytes), {
        applied: false, rows: 1, problemRows: 1, problems: [{ row: 2, column: 'description', code: 'FORMULA', product: name }],
      });
    }
  });
