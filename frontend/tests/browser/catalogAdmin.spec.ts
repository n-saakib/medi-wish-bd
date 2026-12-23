import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { exportCopy, exportDialog } from './catalogExportSupport';
import { importPage, openImport } from './catalogImportSupport';
import {
  activeProduct, categoryManager, chooseWithArrowKeys, copy, createCategory, createProduct, equipmentDraft, expect,
  expectApiError, getProduct, literal, medicineDraft, openProduct, priceProduct, productEditor, productList,
  showCategory, staffContext, tabTo, test, token,
} from './catalogSupport';
import { register, registeredAdmin, signIn, syntheticCustomer, signedInAdmin, signedInModerator, unauthorizedLine } from './support';
import { apiLogPath, frontendUrl, removeRole } from './testApi';

/**
 * The staff catalog pages in the real browser against the real test API: `/staff/categories`, `/staff/products`,
 * `/staff/products/new`, `/staff/products/{id}`, and who reaches `/staff/products/import`.
 */

const importPath = '/staff/products/import';
const catalogPages = ['/staff/products', '/staff/products/new', '/staff/categories', `/staff/products/${randomUUID()}`];

/**
 * Collects uncaught page errors and console errors as `path text`. A 401 line is always allowed: test access tokens
 * live 10 s, so a 401 followed by a silent retry can appear at any time.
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
  return { expectNone: () => expect(errors).toEqual([]) };
}

/** No horizontal scroll on the page itself; a wide table scrolls inside its own container. */
async function expectNoPageScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
}

/**
 * Every visible input, select and textarea has a label, and every visible target is at least 44 × 44 px: buttons,
 * links, inputs and selects by their own box, checkboxes and radios by their label's hit area (the largest label box).
 */
async function expectLabelledTargets(page: Page): Promise<void> {
  const unlabelled = await page.locator('input, select, textarea').evaluateAll((fields) => fields
    .filter((field) => field.getClientRects().length > 0
      && (field as HTMLInputElement).labels?.length === 0 && !field.getAttribute('aria-label'))
    .map((field) => field.outerHTML));
  expect(unlabelled).toEqual([]);
  const small = await page.locator('button, a[href], input, select').evaluateAll((targets) => targets
    .filter((target) => target.getClientRects().length > 0)
    .map((target) => {
      const input = target as HTMLInputElement;
      const boxes = input.type === 'checkbox' || input.type === 'radio'
        ? [...(input.labels ?? [])].map((label) => label.getBoundingClientRect())
        : [target.getBoundingClientRect()];
      const width = Math.max(0, ...boxes.map((box) => box.width));
      const height = Math.max(0, ...boxes.map((box) => box.height));
      return { html: target.outerHTML, width, height };
    })
    .filter(({ width, height }) => width < 44 || height < 44)
    .map(({ html, width, height }) => `${Math.round(width)}×${Math.round(height)} ${html}`));
  expect(small).toEqual([]);
}

/**
 * The nearest ancestor of the page's table that scrolls sideways: its scroll and client widths. The table must scroll
 * inside this container, not the page.
 */
async function tableContainer(page: Page): Promise<{ found: boolean; scrollWidth: number; clientWidth: number }> {
  return page.locator('table').first().evaluate((table) => {
    for (let element = table.parentElement; element; element = element.parentElement) {
      if (element === document.body) break;
      if (['auto', 'scroll'].includes(getComputedStyle(element).overflowX)) {
        return { found: true, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
      }
    }
    return { found: false, scrollWidth: 0, clientWidth: 0 };
  });
}

/** The focused control shows the amber focus ring. */
async function expectFocusRing(page: Page): Promise<void> {
  expect(await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as HTMLElement);
    return { style: style.outlineStyle, color: style.outlineColor, wide: parseFloat(style.outlineWidth) >= 2 };
  })).toEqual({ style: 'solid', color: 'rgb(227, 155, 46)', wide: true });
}

/** Neither kind of new Product offers Active, Pricing or history: pricing needs a saved Product, even for an Admin. */
async function expectNoPricingOnNewProduct(page: Page): Promise<void> {
  const editor = productEditor(page);
  for (const kind of [editor.equipment, editor.medicine]) {
    await kind.check();
    await expect(editor.active).toHaveCount(0);
    await expect(editor.review).toBeVisible();
    await expect(editor.pricing).toHaveCount(0);
    await expect(page.getByLabel(/^(MRP|Selling price) \(৳\)$/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save pricing' })).toHaveCount(0);
    await expect(editor.history).toHaveCount(0);
  }
}

test('E2E-14-04 E2E-14-05 E2E-21-14 only staff reach the catalog and Import pages, which are never cached; Admins and Moderators get their links in order, with the page titles',
  { tag: ['@t14', '@t21', '@chrome-only'] }, async ({ page, browser }) => {
    const expectNotCached = async (target: Page, path: string) => {
      expect((await target.request.get(path)).headers()['cache-control'], path).toBe('no-store');
    };
    const expectNoImportControls = async () => {
      await expect(importPage(page).choose).toHaveCount(0);
      await expect(page.locator('input[type=file]')).toHaveCount(0);
    };

    await test.step('a signed-out visitor is sent to sign-in', async () => {
      for (const path of catalogPages) {
        await page.goto(path);
        await expect(page, path).toHaveURL('/sign-in');
        await expectNotCached(page, path);
      }
    });

    await test.step('neither a signed-out visitor nor a Customer gets the Import page', async () => {
      const errors = collectErrors(page);
      await openImport(page);
      await expect(page).toHaveURL('/sign-in');
      await expectNoImportControls();
      await expectNotCached(page, importPath);
      await register(page, syntheticCustomer());
      await openImport(page);
      await expect(page).toHaveURL('/account');
      await expectNoImportControls();
      errors.expectNone();
    });

    await test.step('a Customer is sent to the account page', async () => {
      for (const path of catalogPages) {
        await page.goto(path);
        await expect(page, path).toHaveURL('/account');
      }
    });

    const expectLinks = async (staffPage: Page, expected: string[]) => {
      await expect(staffPage.getByRole('link', { name: 'Products', exact: true })).toHaveAttribute('href', '/staff/products');
      await expect(staffPage.getByRole('link', { name: 'Categories', exact: true }))
        .toHaveAttribute('href', '/staff/categories');
      // The order: Users and roles (Admins only), then Products, then Categories.
      expect(await staffPage.locator('a[href="/admin/users"], a[href="/staff/products"], a[href="/staff/categories"]')
        .allInnerTexts()).toEqual(expected);
    };

    await test.step('an Admin signed in with the password gets the links and stays on every page', async () => {
      const context = await browser.newContext();
      try {
        const staffPage = await context.newPage();
        const admin = await registeredAdmin(staffPage);
        await signIn(staffPage, admin.username, admin.password);
        await expect(staffPage).toHaveURL('/staff');
        await expectLinks(staffPage, ['Users and roles', 'Products', 'Categories']);
        await expect(staffPage.getByRole('navigation', { name: 'Staff pages' })).toBeVisible();
        await staffPage.getByRole('link', { name: 'Products', exact: true }).click();
        await expect(staffPage).toHaveTitle('Products · Medi Wish');
        await staffPage.getByRole('link', { name: 'New product' }).first().click();
        await expect(staffPage).toHaveTitle('New product · Medi Wish');
        for (const path of [...catalogPages, importPath]) {
          await staffPage.goto(path);
          await expect(staffPage, path).toHaveURL(path);
        }
      } finally {
        await context.close();
      }
    });

    await test.step('a Moderator gets Products and Categories, and reaches Import from the Products page', async () => {
      const moderator = await staffContext(browser, 'moderator');
      try {
        const target = moderator.page;
        const errors = collectErrors(target);
        await expectLinks(target, ['Products', 'Categories']);
        await target.getByRole('link', { name: 'Categories', exact: true }).click();
        await expect(target).toHaveURL('/staff/categories');
        await expect(target.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
        await expect(target).toHaveTitle('Categories · Medi Wish');
        await target.goto('/staff');
        await target.getByRole('link', { name: 'Products', exact: true }).click();
        await expect(target).toHaveURL('/staff/products');
        await target.getByRole('main').getByRole('link', { name: 'Import', exact: true }).click();
        await expect(target).toHaveURL(importPath);
        await expect(importPage(target).heading).toBeVisible();
        await expect(importPage(target).choose).toBeEnabled();
        await expectNotCached(target, importPath);
        errors.expectNone();
      } finally {
        await moderator.context.close();
      }
    });
  });

test('E2E-14-31 a Moderator adds, renames and deactivates a category; blanks and duplicates are explained',
  { tag: ['@t14'] }, async ({ page, actors }) => {
    await signedInModerator(page);
    const admin = await actors('admin');
    const existing = await createCategory(admin, `Existing ${token()}`);
    await page.getByRole('link', { name: 'Categories', exact: true }).click();
    const categories = categoryManager(page);
    const name = `Pain relief ${token()}`;

    await categories.add.click();
    await categories.save.click();
    await expect(page.getByText(copy.categoryNameRequired)).toBeVisible();
    await expect(categories.name).toHaveAccessibleDescription(literal(copy.categoryNameRequired));
    await expect(categories.name).toBeFocused();

    await categories.name.fill(existing.name.toUpperCase());
    await categories.save.click();
    await expect(categories.name).toHaveAccessibleDescription(literal(copy.categoryNameTaken));
    // The server's refusal returns focus to the re-enabled name field, which announces the description.
    await expect(categories.name).toBeFocused();

    await categories.name.fill(name);
    await categories.save.click();
    await expect(page.getByRole('status').filter({ hasText: copy.categorySaved })).toBeFocused();
    // The run's schema is shared, so the new row may be on any page.
    const { row } = await showCategory(page, name);
    await expect(row.getByRole('cell', { name: '0', exact: true })).toBeVisible();
    await expect(row.getByText('Active', { exact: true })).toBeVisible();

    await row.getByRole('button', { name: 'Edit' }).click();
    await categories.name.fill(`${name} and fever`);
    await categories.save.click();
    await expect(page.getByRole('status').filter({ hasText: copy.categorySaved })).toBeVisible();
    const { row: renamed } = await showCategory(page, `${name} and fever`);

    await renamed.getByRole('button', { name: 'Edit' }).click();
    await categories.active.uncheck();
    await categories.save.click();
    await expect(renamed.getByText('Inactive', { exact: true })).toBeVisible();

    await page.reload();
    await expect((await showCategory(page, `${name} and fever`)).row.getByText('Inactive', { exact: true }))
      .toBeVisible();
    await expect(page.getByRole('button', { name: /delete|remove/i })).toHaveCount(0);
  });

test('E2E-14-33 a Moderator creates and edits a Medicine but never its price; an Admin prices and activates it',
  { tag: ['@t14', '@smoke'] }, async ({ page, browser, actors }) => {
    // Only what this test adds to the packaged API's log is scanned at the end.
    const logStart = statSync(apiLogPath).size;
    const marker = `Zq${token()}Log`;
    const categoryName = `Pain relief ${marker}`;
    const productName = `${marker} name`;
    const genericName = `${marker} generic`;
    const sellingPrice = '7654321.98';
    const mrp = '7654321.99';
    const refusedPrice = '8765432.10';
    const adminApi = await actors('admin');
    const moderator = await signedInModerator(page);
    const editor = productEditor(page);
    const bodies: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/staff/products') {
        bodies.push(request.postData() ?? '');
      }
    });
    let productPath = '';

    await test.step('Categories → Add category', async () => {
      await page.getByRole('link', { name: 'Categories', exact: true }).click();
      const categories = categoryManager(page);
      await categories.add.click();
      await categories.name.fill(categoryName);
      await categories.save.click();
      await showCategory(page, categoryName);
    });

    await test.step('Products → New product → a Medicine is saved inactive with "Needs price"', async () => {
      await page.goto('/staff');
      await page.getByRole('link', { name: 'Products', exact: true }).click();
      await expect(page).toHaveURL('/staff/products');
      await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible();
      await page.getByRole('link', { name: 'New product' }).first().click();
      await expect(page).toHaveURL('/staff/products/new');
      await expectNoPricingOnNewProduct(page);
      await editor.name.fill(productName);
      await editor.brandName.fill('Napa');
      await editor.genericName.fill(genericName);
      await editor.manufacturer.fill('Beximco');
      await editor.dosageForm.fill('Tablet 500 mg');
      await editor.saleUnit.fill('Strip of 10 tablets');
      await editor.description.fill(`${marker} description`);
      await expect(editor.saleUnit).toHaveAccessibleDescription(literal(copy.saleUnitHint));
      await editor.category.selectOption({ label: categoryName });
      // Sale Unit explains what one quantity means; that label is not an inventory field.
      await expect(page.getByLabel(/^(?!Sale unit\b).*(stock|quantity|batch|expiry)/i)).toHaveCount(0);
      await editor.save.click();
      await expect(page).toHaveURL(/\/staff\/products\/[0-9a-f-]{36}$/);
      expect(new URL(page.url()).origin).toBe(frontendUrl);
      productPath = new URL(page.url()).pathname;
      await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(Object.keys(JSON.parse(bodies[0]) as Record<string, unknown>)).not.toContain('active');
      await expect(editor.active).toBeVisible();
      await expect(editor.active).not.toBeChecked();
      await expect(editor.statusChip('Needs price')).toBeVisible();
      await expect(page.getByText(`Last edited by ${moderator.username} · version 0`)).toBeVisible();
      await expect(editor.history.getByRole('listitem')).toHaveCount(1);
      await expect(editor.history).toContainText(`Created by ${moderator.username}`);
    });

    await test.step('the Moderator sees Pricing read-only with the note', async () => {
      await expect(editor.mrp).toBeDisabled();
      await expect(editor.sellingPrice).toBeDisabled();
      await expect(editor.pricing.getByText(copy.moderatorPricingNote)).toBeVisible();
      await expect(editor.savePricing).toHaveCount(0);
    });

    await test.step('Active → Save → the price-required message next to Active; nothing is saved', async () => {
      await editor.active.check();
      await editor.save.click();
      await expect(page.getByText(copy.priceRequiredModerator)).toBeVisible();
      await expect(editor.active).toHaveAccessibleDescription(literal(copy.priceRequiredModerator));
      await expect(editor.sellingPrice).toHaveAccessibleDescription(literal(copy.moderatorPricingNote));
      await page.reload();
      await expect(editor.statusChip('Needs price')).toBeVisible();
      await expect(editor.active).not.toBeChecked();
    });

    const admin = await staffContext(browser, 'admin');
    try {
      const adminEditor = productEditor(admin.page);
      await test.step('an Admin’s new-product form has no Pricing either', async () => {
        await admin.page.goto('/staff/products/new');
        await expectNoPricingOnNewProduct(admin.page);
      });

      await test.step('an Admin saves pricing, and the history names them', async () => {
        await admin.page.goto(productPath);
        await expect(admin.page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
        await expect(adminEditor.sellingPrice).toBeEditable();
        await expect(adminEditor.mrp).toBeEditable();
        await expect(adminEditor.savePricing).toBeVisible();
        await expect(adminEditor.history.getByRole('listitem')).toHaveCount(1);
        await adminEditor.mrp.fill(mrp);
        await adminEditor.sellingPrice.fill(sellingPrice);
        await adminEditor.savePricing.click();
        await expect(adminEditor.status(copy.pricingSaved)).toBeVisible();
        await expect(adminEditor.history)
          .toContainText(`Price set to ৳7,654,321.98 (MRP ৳7,654,321.99) by ${admin.user.username}`);
        await expect(adminEditor.statusChip('Inactive')).toBeVisible();
      });

      await test.step('Active → Save uses the pricing version, so it is not stale', async () => {
        await adminEditor.active.check();
        await adminEditor.save.click();
        await expect(adminEditor.status(copy.productSaved)).toBeVisible();
        await expect(adminEditor.statusChip('Active')).toBeVisible();
      });

      await test.step('after a reload: Active, the price, and three history rows', async () => {
        await admin.page.reload();
        await expect(adminEditor.statusChip('Active')).toBeVisible();
        await expect(adminEditor.active).toBeChecked();
        await expect(adminEditor.sellingPrice).toHaveValue(sellingPrice);
        await expect(adminEditor.mrp).toHaveValue(mrp);
        await expect(admin.page.getByText(`Last edited by ${admin.user.username} · version 2`)).toBeVisible();
        const rows = adminEditor.history.getByRole('listitem');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(0)).toContainText(`Activated by ${admin.user.username}`);
        await expect(rows.nth(1))
          .toContainText(`Price set to ৳7,654,321.98 (MRP ৳7,654,321.99) by ${admin.user.username}`);
        await expect(rows.nth(2)).toContainText(`Created by ${moderator.username}`);
      });

      await test.step('the Products list shows the priced, active row, and a search can match nothing', async () => {
        await admin.page.goto('/staff/products');
        const list = productList(admin.page);
        await list.search.fill(productName);
        await list.apply.click();
        const row = list.row(productName);
        for (const text of [genericName, 'Beximco', categoryName, 'Strip of 10 tablets', '৳7,654,321.99',
          '৳7,654,321.98', 'Active']) {
          await expect(row, text).toContainText(text);
        }
        await row.getByRole('link', { name: 'Edit' }).click();
        await expect(admin.page).toHaveURL(productPath);
        await admin.page.goto('/staff/products');
        await list.search.fill(`${marker} search`);
        await list.apply.click();
        await expect(admin.page.getByText(copy.noMatches)).toBeVisible();
      });
    } finally {
      await admin.context.close();
    }

    const productId = productPath.split('/').at(-1)!;
    await test.step('a selling price above the MRP is refused', async () => {
      const { version } = await getProduct(adminApi, productId);
      await expectApiError(await adminApi.put(`/api/staff/products/${productId}/pricing`,
        { sellingPrice: refusedPrice, mrp: '1.00', version }), 400, 'INVALID_REQUEST');
    });

    await test.step('the Moderator reloads and sees the Admin’s prices, still read-only', async () => {
      await page.reload();
      await expect(editor.statusChip('Active')).toBeVisible();
      await expect(editor.sellingPrice).toHaveValue(sellingPrice);
      await expect(editor.mrp).toHaveValue(mrp);
      await expect(editor.sellingPrice).toBeDisabled();
      await expect(editor.mrp).toBeDisabled();
      await expect(editor.pricing.getByText(copy.moderatorPricingNote)).toBeVisible();
      await expect(editor.savePricing).toHaveCount(0);
      await expect(editor.pricing.locator('input:not([disabled])')).toHaveCount(0);
    });

    await test.step('the Moderator edits catalog fields and the review flag of the priced Product', async () => {
      await editor.review.check();
      await editor.manufacturer.fill('Beximco Pharmaceuticals');
      await editor.save.click();
      await expect(editor.status(copy.productSaved)).toBeVisible();
      await expect(editor.history.getByRole('listitem').nth(0)).toContainText(`by ${moderator.username}`);
      await expect(editor.history).toContainText(`Review flag turned on by ${moderator.username}`);
      await expect(editor.history).toContainText(`Details edited by ${moderator.username}`);
      expect(await getProduct(adminApi, productId)).toMatchObject({ requireValidation: true, sellingPrice, mrp,
        manufacturer: 'Beximco Pharmaceuticals' });
    });

    await test.step('the API log records the responses and keeps product text, searches and prices out', async () => {
      const log = readFileSync(apiLogPath).subarray(logStart).toString('utf8');
      expect(log).toContain('"message":"HTTP response status=201');
      for (const secret of [marker, categoryName, sellingPrice, mrp, refusedPrice]) {
        expect(log.includes(secret), `${secret} in the API log`).toBe(false);
      }
    });
  });

test('E2E-14-37 two tabs on one product: the second save is stale, Reload shows the first save, then it saves',
  { tag: ['@t14', '@chrome-only'] }, async ({ page, context, actors }) => {
    await signedInAdmin(page);
    const moderator = await actors('moderator');
    const product = await createProduct(moderator, medicineDraft((await createCategory(moderator)).id));
    await openProduct(page, product);
    const second = await context.newPage();
    await openProduct(second, product);

    const firstEditor = productEditor(page);
    const renamed = `${product.name} renamed`;
    await firstEditor.name.fill(renamed);
    await firstEditor.save.click();
    await expect(firstEditor.status(copy.productSaved)).toBeVisible();

    const secondEditor = productEditor(second);
    await secondEditor.description.fill('Edited in the second tab.');
    await secondEditor.save.click();
    const stale = second.getByRole('alert').filter({ hasText: copy.productStale });
    await expect(stale).toBeVisible();
    await stale.getByRole('button', { name: 'Reload' }).click();
    await expect(second.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
    await expect(secondEditor.description).toHaveValue('');
    await expect(stale).toHaveCount(0);

    await secondEditor.description.fill('Edited after reloading.');
    await secondEditor.save.click();
    await expect(secondEditor.status(copy.productSaved)).toBeVisible();
    expect(await getProduct(moderator, product.id)).toMatchObject({ name: renamed, description: 'Edited after reloading.',
      version: 2 });
  });

test('E2E-14-39 the Products list searches, filters and pages by keyboard, and keeps searches out of URLs and console',
  { tag: ['@t14'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const category = await createCategory(admin, `List care ${token()}`);
    const mark = token();
    const products = [];
    for (let index = 1; index <= 21; index += 1) {
      products.push(await createProduct(admin, medicineDraft(category.id,
        { name: `List ${mark} ${String(index).padStart(2, '0')}`, requireValidation: index === 2 })));
    }
    await activeProduct(admin, equipmentDraft(category.id, { name: `List ${mark} 00 glucometer` }), '1350.00', '1400.00');
    const priced = await priceProduct(admin, products[20], '9999999.99');
    expect(priced.status).toBe('INACTIVE');

    const list = productList(page);
    const consoleText: string[] = [];
    const pageUrls: string[] = [];
    page.on('console', (message) => consoleText.push(message.text()));
    page.on('framenavigated', (frame) => pageUrls.push(frame.url()));
    await page.goto('/staff/products');
    await list.search.fill(mark);
    await list.apply.click();
    await expect(page.getByText('Showing 1–20 of 22')).toBeVisible();
    await expect(list.rows).toHaveCount(20);
    const glucometer = list.row(`List ${mark} 00 glucometer`);
    for (const text of ['৳1,400.00', '৳1,350.00', 'Active', '1 piece']) await expect(glucometer).toContainText(text);
    await expect(list.row(`List ${mark} 01`)).toContainText('Needs price');
    await expect(glucometer.getByText('Active', { exact: true })).toHaveCSS('color', 'rgb(23, 122, 59)');
    await expect(list.row(`List ${mark} 01`).getByText('Needs price', { exact: true }))
      .toHaveCSS('color', 'rgb(154, 91, 0)');
    await expect(list.row(`List ${mark} 01`)).toContainText('Not set');
    await expect(list.row(`List ${mark} 02`).getByText('Review', { exact: true })).toBeVisible();
    await expect(list.row(`List ${mark} 02`).getByText('Review', { exact: true }))
      .toHaveCSS('color', 'rgb(29, 95, 191)');
    // Keyboard paging: the last page disables Next, so focus moves to Previous rather than the page body.
    await list.next.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Showing 21–22 of 22')).toBeVisible();
    await expect(list.previous).toBeFocused();
    await expect(list.rows).toHaveCount(2);
    await expect(list.row(`List ${mark} 21`)).toContainText('৳9,999,999.99');
    await expect(list.row(`List ${mark} 21`)).toContainText('Inactive');
    await expect(list.row(`List ${mark} 21`).getByText('Inactive', { exact: true }))
      .toHaveCSS('color', 'rgb(90, 110, 103)');
    await list.previous.click();
    await expect(page.getByText('Showing 1–20 of 22')).toBeVisible();

    await list.status.selectOption({ label: 'Active' });
    await list.apply.click();
    await expect(list.rows).toHaveCount(1);
    await list.status.selectOption({ label: 'Inactive' });
    await list.apply.click();
    await expect(list.rows).toHaveCount(1);
    await list.status.selectOption({ label: 'Needs price (not purchasable)' });
    await list.apply.click();
    await expect(page.getByText('Showing 1–20 of 20')).toBeVisible();
    await list.reviewOnly.check();
    await list.apply.click();
    await expect(list.rows).toHaveCount(1);
    await expect(list.row(`List ${mark} 02`)).toBeVisible();

    await list.reviewOnly.uncheck();
    await list.status.selectOption({ label: 'Any status' });
    await list.search.fill('');
    await list.category.selectOption({ label: category.name });
    await list.apply.click();
    await expect(page.getByText('Showing 1–20 of 22')).toBeVisible();

    await list.search.fill(`Nothing ${token()}`);
    await list.apply.click();
    await expect(page.getByText(copy.noMatches)).toBeVisible();
    // No filter offers stock.
    await expect(page.getByLabel(/stock|availability/i)).toHaveCount(0);

    // Search terms and product names stay out of page URLs and the console.
    for (const text of [mark, 'Nothing']) {
      expect(pageUrls.filter((url) => url.includes(text)), text).toEqual([]);
      expect(consoleText.filter((line) => line.includes(text)), text).toEqual([]);
    }
  });

test('E2E-14-44 an Admin page that loses its role mid-session is refused pricing and changes nothing',
  { tag: ['@t14', '@chrome-only'] }, async ({ page, actors }) => {
    const admin = await signedInAdmin(page);
    const moderator = await actors('moderator');
    const product = await createProduct(moderator, equipmentDraft((await createCategory(moderator)).id));
    const editor = productEditor(page);
    await openProduct(page, product);
    // The operator replaces ADMIN with CUSTOMER in SQL; the page's session stays active.
    removeRole(admin.username, 'ADMIN');
    await editor.sellingPrice.fill('75.00');
    await editor.savePricing.click();
    // Scope the shared access-denied alert to the editor, excluding Next.js's route announcer.
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
    await expect(editor.status(copy.pricingSaved)).toHaveCount(0);
    await expect(editor.sellingPrice).toHaveValue('75.00');
    expect(await getProduct(moderator, product.id)).toMatchObject({ sellingPrice: null, version: 0 });
  });

test('E2E-14-41 keyboard only: an Admin creates, prices, activates, edits and deactivates Equipment',
  { tag: ['@t14'] }, async ({ page, actors }) => {
    const user = await signedInAdmin(page);
    const admin = await actors('admin');
    // A name sorting near the top keeps the arrow-key walk through the shared run's categories short.
    const category = await createCategory(admin, `0 Keyboard ${token()}`);
    const editor = productEditor(page);
    const name = `Keyboard scale ${token()}`;
    let productId = '';

    await test.step('create', async () => {
      await page.goto('/staff/products/new');
      await tabTo(page, editor.medicine);
      await expectFocusRing(page);
      await page.keyboard.press('ArrowDown');
      await expect(editor.equipment).toBeChecked();
      // Equipment has no generic/salt name or dosage form.
      await expect(editor.genericName).toHaveCount(0);
      await expect(editor.dosageForm).toHaveCount(0);
      await expectLabelledTargets(page);
      await tabTo(page, editor.name);
      await expectFocusRing(page);
      await page.keyboard.type(name);
      await tabTo(page, editor.category);
      await chooseWithArrowKeys(page, editor.category, category.name);
      await tabTo(page, editor.saleUnit);
      await page.keyboard.type('1 piece');
      await tabTo(page, editor.save);
      await expectFocusRing(page);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      // The new Product's page confirms the save and keeps keyboard focus on the confirmation.
      await expect(editor.status(copy.productSaved)).toBeFocused();
      // The kind is fixed once created.
      await expect(page.getByRole('radio')).toHaveCount(0);
      await expect(page.getByText('Equipment', { exact: true })).toBeVisible();
      productId = new URL(page.url()).pathname.split('/').at(-1)!;
    });

    await test.step('price and activate', async () => {
      await expectLabelledTargets(page);
      await tabTo(page, editor.sellingPrice);
      await page.keyboard.type('999.00');
      await tabTo(page, editor.savePricing);
      await page.keyboard.press('Enter');
      await expect(editor.status(copy.pricingSaved)).toBeVisible();
      await tabTo(page, editor.active);
      await page.keyboard.press('Space');
      await tabTo(page, editor.save);
      await page.keyboard.press('Enter');
      await expect(editor.statusChip('Active')).toBeVisible();
    });

    await test.step('edit a text field, then the price', async () => {
      await tabTo(page, editor.name);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(`${name} v2`);
      await tabTo(page, editor.save);
      await page.keyboard.press('Enter');
      await expect(editor.status(copy.productSaved)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: `${name} v2` })).toBeVisible();
      await tabTo(page, editor.sellingPrice);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('1000.00');
      await tabTo(page, editor.savePricing);
      await page.keyboard.press('Enter');
      await expect(editor.history).toContainText('Price set to ৳1,000.00');
      expect(await getProduct(admin, productId)).toMatchObject({ name: `${name} v2`, sellingPrice: '1000.00',
        status: 'ACTIVE' });
    });

    await test.step('deactivate, and the history stays', async () => {
      await tabTo(page, editor.active);
      await page.keyboard.press('Space');
      await tabTo(page, editor.save);
      await page.keyboard.press('Enter');
      await expect(editor.statusChip('Inactive')).toBeVisible();
      await expect(editor.status(copy.productSaved)).toBeVisible();
      await page.reload();
      await expect(editor.statusChip('Inactive')).toBeVisible();
      await expect(editor.sellingPrice).toHaveValue('1000.00');
      await expect(editor.mrp).toHaveValue('');
      const rows = editor.history.getByRole('listitem');
      await expect(rows).toHaveCount(6);
      for (const [index, text] of ['Deactivated by', 'Price set to ৳1,000.00 by', 'Details edited by', 'Activated by',
        'Price set to ৳999.00 by', 'Created by'].entries()) {
        await expect(rows.nth(index)).toContainText(`${text} ${user.username}`);
      }
    });

    await test.step('the list and categories pages are labelled, with 44 × 44 px targets', async () => {
      // Each list has loaded (a row's Edit control and the pager show) before its targets are measured.
      await page.goto('/staff/products');
      await expect(productList(page).rows.first().getByRole('link', { name: 'Edit' })).toBeVisible();
      await expectLabelledTargets(page);
      await page.goto('/staff/categories');
      await expect(categoryManager(page).rows.first().getByRole('button', { name: 'Edit' })).toBeVisible();
      await expect(categoryManager(page).pager).toBeVisible();
      await expectLabelledTargets(page);
    });
  });

test('E2E-14-42 list, editor, categories and the export dialog fit 360/375 px and 1280 px',
  { tag: ['@t14', '@t22'] }, async ({ page, actors }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await signedInAdmin(page);
    const admin = await actors('admin');
    const product = await activeProduct(admin,
      medicineDraft((await createCategory(admin, 'Category ' + token() + 'x'.repeat(63))).id,
        { saleUnit: 'Strip of 10 film-coated tablets' }), '1350.00', '1400.00');
    const list = productList(page);

    await test.step('375 px: the list, editor and categories pages never scroll sideways', async () => {
      await page.goto('/staff/products');
      // A row's Edit link proves the products have loaded before the page width is checked.
      await expect(list.rows.first().getByRole('link', { name: 'Edit' })).toBeAttached();
      await expectNoPageScroll(page);
      // The table is wider than the phone, so its own container scrolls, and its last column can be brought into view.
      const container = await tableContainer(page);
      expect(container.found).toBe(true);
      expect(container.scrollWidth).toBeGreaterThan(container.clientWidth);
      const lastColumn = list.rows.first().locator('td').last();
      await lastColumn.scrollIntoViewIfNeeded();
      // Chromium can clip a fractional cell border; the complete interactive target must be in view.
      await expect(lastColumn).toBeInViewport({ ratio: 0.99 });
      await expect(lastColumn.getByRole('link', { name: 'Edit' })).toBeInViewport({ ratio: 1 });
      await expectNoPageScroll(page);
      await openProduct(page, product);
      await expectNoPageScroll(page);
      await page.goto('/staff/categories');
      // The categories table has loaded before the page width is checked.
      await expect(categoryManager(page).rows.first().getByRole('button', { name: 'Edit' })).toBeAttached();
      await expectNoPageScroll(page);
    });

    const exporter = exportDialog(page);
    for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      const size = `${viewport.width}×${viewport.height}`;
      await test.step(`${size}: the Products page and the export dialog fit`, async () => {
        await page.setViewportSize(viewport);
        await page.goto('/staff/products');
        await expect(list.rows.first()).toBeVisible();
        await expect(exporter.open, size).toBeVisible();
        await expect(page.getByRole('link', { name: 'New product' }).first(), size).toBeVisible();
        await expectNoPageScroll(page);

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
        // The dialog says the file has today's derived prices.
        await expect(exporter.hint, size).toHaveText(exportCopy.hint);
        await expect(page.getByText('Exports catalog fields only; no customer or order data.')).toHaveCount(0);
        if (viewport.width === 360) {
          await expect(exporter.hint).toBeInViewport({ ratio: 1 });
          await expect(exporter.download).toBeInViewport({ ratio: 1 });
        }
        await exporter.cancel.click();
        await expect(exporter.dialog, size).toBeHidden();
      });
    }

    await test.step('1280×800: the editor and categories pages do not scroll sideways', async () => {
      await openProduct(page, product);
      await expectNoPageScroll(page);
      await page.goto('/staff/categories');
      await expect(categoryManager(page).rows.first().getByRole('button', { name: 'Edit' })).toBeVisible();
      await expectNoPageScroll(page);
    });
  });
