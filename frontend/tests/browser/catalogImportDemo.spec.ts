import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  categoryManager, expect, getProduct, openProduct, productEditor, productList, showCategory, staffContext, test, token,
} from './catalogSupport';
import { csv, importHeader, xlsx, type ImportRow } from './catalogImportFixtures';
import {
  expectTiles, exportRow, importCopy, importCounts, importMessages, importPage, onlyProduct, openImport, previewFile,
  sessionTables,
} from './catalogImportSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { signedInAdmin } from './support';
import { tableFingerprints } from './testApi';

/** The only opt-in test. Ordinary runs skip the file before any fixture runs. */
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to save the Ticket 21 browser/API demonstration.');

test('E2E-21-26 Recorded demonstration', { tag: ['@t21-demo'] }, async ({ page, browser, actors }, testInfo) => {
  test.skip(testInfo.project.name !== 'chrome', 'The Ticket 21 demonstration is recorded in Chrome only.');
  test.setTimeout(240_000);
  const output = join(process.env.MEDI_WISH_DEMO_DIR!, testInfo.project.name);
  await mkdir(output, { recursive: true });
  const screenshot = async (target: Page, name: string) => {
    const path = join(output, `${name}.png`);
    await target.screenshot({ path, fullPage: true });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };

  const mark = token();
  const categoryName = `Demo Import ${mark}`;
  const existingName = `Demo Syrup ${mark}`;
  const renamed = `Demo Syrup renamed ${mark}`;
  const tabletName = `Demo Import Tablet ${mark}`;
  const scaleName = `Demo Import Scale ${mark}`;
  const adminUser = await signedInAdmin(page);
  const admin = await actors('admin');
  const startCounts = importCounts();
  const adminEditor = productEditor(page);
  const adminImport = importPage(page);
  let existingId = '';

  await test.step('1: the Admin creates the Category and one priced, active Product through the pages', async () => {
    await page.getByRole('link', { name: 'Categories', exact: true }).click();
    const categories = categoryManager(page);
    await categories.add.click();
    await categories.name.fill(categoryName);
    await categories.save.click();
    await showCategory(page, categoryName);

    await page.goto('/staff/products/new');
    await adminEditor.medicine.check();
    await adminEditor.name.fill(existingName);
    await adminEditor.brandName.fill(`Synthbrand ${mark}`);
    await adminEditor.genericName.fill('Synthetic generic');
    await adminEditor.manufacturer.fill('Synthetic Labs');
    await adminEditor.dosageForm.fill('Syrup 5 mg/5 ml');
    await adminEditor.saleUnit.fill('1 bottle of 100 ml');
    await adminEditor.category.selectOption({ label: categoryName });
    await adminEditor.save.click();
    await expect(page).toHaveURL(/\/staff\/products\/[0-9a-f-]{36}$/);
    existingId = new URL(page.url()).pathname.split('/').at(-1)!;
    await expect(page.getByRole('heading', { level: 1, name: existingName })).toBeVisible();
    await adminEditor.mrp.fill('120.00');
    await adminEditor.sellingPrice.fill('100.00');
    await adminEditor.savePricing.click();
    await expect(adminEditor.history).toContainText(`Price set to ৳100.00 (MRP ৳120.00) by ${adminUser.username}`);
    await adminEditor.active.check();
    await adminEditor.save.click();
    await expect(adminEditor.statusChip('Active')).toBeVisible();
    expect(await getProduct(admin, existingId)).toMatchObject({ status: 'ACTIVE', sellingPrice: '100.00', mrp: '120.00' });
    await screenshot(page, '01-admin-category-and-product');
  });

  const moderator = await staffContext(browser, 'moderator');
  try {
    const target = moderator.page;
    const ui = importPage(target);
    let moderatorCsv: Buffer = Buffer.alloc(0);

    await test.step('2: the Moderator opens Import, downloads the template and chooses a CSV', async () => {
      await target.getByRole('link', { name: 'Products', exact: true }).click();
      await target.getByRole('main').getByRole('link', { name: 'Import', exact: true }).click();
      await expect(target).toHaveURL('/staff/products/import');
      await expect(ui.heading).toBeVisible();
      const [download] = await Promise.all([target.waitForEvent('download'), ui.template.click()]);
      expect(download.suggestedFilename()).toBe('catalog-import-template.csv');
      expect((await readFile(await download.path(), 'utf8')).replace(/^﻿/, '').replace(/\r?\n$/, ''))
        .toBe(importHeader.join(','));
      await screenshot(target, '02-import-page-and-template');
      // The changed price cell is on a new row: a Moderator's price cells are ignored (D4). On the update row it would
      // make step 6's re-upload by the Admin a STALE problem, which disables Import (plan §4.0.2).
      const rows: ImportRow[] = [
        { kind: 'MEDICINE', name: tabletName, genericName: 'Synthetic generic', dosageForm: 'Tablet 5 mg',
          manufacturer: 'Synthetic Labs', category: categoryName, saleUnit: 'Strip of 10 tablets',
          requireValidation: 'false', sellingPrice: '5.00' },
        { kind: 'EQUIPMENT', name: scaleName, manufacturer: 'Synthetic Devices', category: categoryName,
          saleUnit: '1 piece', requireValidation: 'false' },
        { ...exportRow(await getProduct(admin, existingId)), name: renamed, sellingPrice: '', mrp: '' },
      ];
      moderatorCsv = csv(rows);
      await previewFile(target, `demo-${mark}.csv`, moderatorCsv);
      await expect(ui.fileName(`demo-${mark}.csv`)).toBeVisible();
    });

    await test.step('3: the preview shows New 2, Updated 1, no problems and the price notice', async () => {
      await expectTiles(target, 2, 1, 0);
      await expect(ui.problems).toHaveCount(0);
      await expect(ui.notice).toHaveText(importCopy.moderatorNotice(1));
      await expect(ui.importButton).toHaveText(importCopy.importRows(3));
      await screenshot(target, '03-moderator-preview');
    });

    await test.step('4: the Moderator imports; new Products need a price, the existing one keeps its price', async () => {
      await ui.importButton.click();
      await expect(ui.result).toHaveText(importCopy.success(2, 1));
      await expect(ui.result).toBeFocused();
      await screenshot(target, '04-import-complete');
      await target.goto('/staff/products');
      const list = productList(target);
      await list.search.fill(mark);
      await list.apply.click();
      await expect(list.row(tabletName)).toContainText('Needs price');
      await expect(list.row(scaleName)).toContainText('Needs price');
      await expect(list.row(renamed)).toContainText('৳100.00');
      await expect(list.row(renamed)).toContainText('Active');
      await screenshot(target, '04-products-list');
    });

    let adminXlsx: Buffer = Buffer.alloc(0);
    const tabletId = (await onlyProduct(admin, tabletName)).id;

    await test.step('5: the Admin\'s XLSX prices and activates one new Product', async () => {
      adminXlsx = xlsx([{ ...exportRow(await getProduct(admin, tabletId)), sellingPrice: '45.50', mrp: '50.00',
        active: 'true' }]);
      await openImport(page);
      await previewFile(page, `demo-${mark}.xlsx`, adminXlsx);
      await expectTiles(page, 0, 1, 0);
      await expect(adminImport.notice).toHaveCount(0);
      await adminImport.importButton.click();
      await expect(adminImport.result).toHaveText(importCopy.success(0, 1));
      await openProduct(page, { id: tabletId, name: tabletName });
      await expect(adminEditor.statusChip('Active')).toBeVisible();
      await expect(adminEditor.sellingPrice).toHaveValue('45.50');
      await expect(adminEditor.mrp).toHaveValue('50.00');
      const history = adminEditor.history.getByRole('listitem');
      await expect(history).toHaveCount(3);
      await expect(history.nth(0)).toContainText(`Activated by ${adminUser.username}`);
      await expect(history.nth(1)).toContainText(`Price set to ৳45.50 (MRP ৳50.00) by ${adminUser.username}`);
      await expect(history.nth(2)).toContainText(`Created by ${moderator.user.username}`);
      await screenshot(page, '05-admin-activated-history');
    });

    await test.step('6: re-uploads change nothing: "already imported" and "changes nothing"', async () => {
      const fingerprints = tableFingerprints(sessionTables);
      const counts = importCounts();
      await openImport(page);
      await previewFile(page, `demo-${mark}.csv`, moderatorCsv);
      await adminImport.importButton.click();
      const already = page.getByRole('main').getByRole('alert')
        .filter({ hasText: importMessages.IMPORT_ALREADY_APPLIED });
      await expect(already).toHaveText(importMessages.IMPORT_ALREADY_APPLIED);
      await expect(already).toBeFocused();
      await screenshot(page, '06-already-imported');

      await previewFile(page, `demo-${mark}.xlsx`, adminXlsx);
      await expectTiles(page, 0, 0, 0);
      await expect(page.getByRole('main').getByText(importCopy.nothingToImport, { exact: true })).toBeVisible();
      await expect(page.getByRole('main').getByText(importCopy.unchanged(1), { exact: true })).toBeVisible();
      await expect(adminImport.importButton).toBeDisabled();
      await screenshot(page, '06-changes-nothing');
      expect(tableFingerprints(sessionTables)).toEqual(fingerprints);
      expect(importCounts()).toEqual(counts);
    });

    await test.step('7: an empty Sale unit and a formula cell are listed and block Import', async () => {
      const counts = importCounts();
      const rows: ImportRow[] = [
        { kind: 'EQUIPMENT', name: `Demo no unit ${mark}`, category: categoryName, saleUnit: '',
          requireValidation: 'false' },
        { kind: 'EQUIPMENT', name: `Demo formula ${mark}`, category: categoryName, saleUnit: '1 piece',
          requireValidation: 'false', description: 'placeholder' },
      ];
      await previewFile(page, `demo-problems-${mark}.xlsx`,
        xlsx(rows, { formula: { row: 3, column: 'description', expression: '=1+1', cached: '2' } }));
      await expectTiles(page, 0, 0, 2);
      const lines = adminImport.problems.locator('tbody tr');
      await expect(lines).toHaveCount(2);
      await expect(lines.nth(0).getByRole('cell').nth(0)).toHaveText('2');
      await expect(lines.nth(0).getByRole('cell').nth(1)).toHaveText(`Demo no unit ${mark}`);
      await expect(lines.nth(1).getByRole('cell').nth(0)).toHaveText('3');
      await expect(lines.nth(1).getByRole('cell').nth(1)).toHaveText(`Demo formula ${mark}`);
      await expect(adminImport.importButton).toBeDisabled();
      await expect(page.getByRole('main').getByText(importCopy.fixFile, { exact: true })).toBeVisible();
      await screenshot(page, '07-problems-block-import');
      expect(importCounts()).toEqual(counts);
    });

    await test.step('8: the active Product is on the public storefront at its price', async () => {
      await openStorefront(page, `/products/${tabletId}`);
      const view = storefront(page);
      await expect(view.heading).toHaveText(tabletName);
      await expect(view.price).toHaveText([taka('45.50')]);
      await expect(view.mrpLabel).toHaveText([`MRP ${taka('50.00')}`]);
      await screenshot(page, '08-storefront-product');
    });

    expect(await getProduct(admin, tabletId)).toMatchObject({ status: 'ACTIVE', sellingPrice: '45.50', mrp: '50.00' });
    expect((await onlyProduct(admin, scaleName)).status).toBe('NEEDS_PRICE');
    expect(await getProduct(admin, existingId)).toMatchObject({
      name: renamed, status: 'ACTIVE', sellingPrice: '100.00', mrp: '120.00',
    });
    expect(importCounts().catalogImports).toBe(startCounts.catalogImports + 2);
  } finally {
    await moderator.context.close();
  }
});
