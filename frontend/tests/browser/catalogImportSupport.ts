import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';
import {
  apiMessages, getProduct, listProducts, literal, medicineDraft, token, type ApiActor, type ApiErrorCode, type Product,
  type ProductSummary,
} from './catalogSupport';
import { row, type ImportColumn, type ImportRow } from './catalogImportFixtures';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 21 (catalog import) end-to-end helpers: the import contract of plan §4.0.3, API calls with Playwright's
 * multipart and with a hand-built body, report and error assertions, database reads and the Import page's locators.
 * Not a spec.
 */

export const importRoutes = {
  preview: '/api/staff/catalog-imports/preview',
  apply: '/api/staff/catalog-imports',
} as const;

/** The exact, sorted keys of an import report (with Ticket 22.01's `derivedCellsIgnored`) and of one problem. */
export const reportKeys = [
  'applied', 'created', 'derivedCellsIgnored', 'priceCellsIgnored', 'problemRows', 'problems', 'rows', 'unchanged', 'updated',
];
export const problemKeys = ['code', 'column', 'product', 'row'];

/** The four new error messages, exactly as plan §4.0.3 words them. */
export const importMessages = {
  IMPORT_FILE_INVALID: 'The file could not be read. Upload a .csv or .xlsx file made from the template.',
  IMPORT_COLUMNS_INVALID: 'The file\'s columns do not match the template.',
  IMPORT_TOO_MANY_ROWS: 'The file has too many rows. Import at most 1,000 rows at a time.',
  IMPORT_ALREADY_APPLIED: 'This file was already imported.',
} as const;
export type ImportErrorCode = keyof typeof importMessages | ApiErrorCode;

/** `1 row` or `{n} rows`. */
function rowsText(n: number): string {
  return n === 1 ? '1 row' : `${n} rows`;
}

/** The Import page's English copy (plan T3 UI rules); counted strings are functions with the plan's plural forms. */
export const importCopy = {
  heading: 'Import products',
  lead: 'Add or update products from a CSV or Excel file. The same permissions apply as editing one product.',
  template: 'Download template',
  choose: 'Choose a .csv or .xlsx file',
  limits: 'max 3 MB · up to 1,000 rows',
  checking: 'Checking the file…',
  remove: 'Remove',
  tiles: { created: 'New', updated: 'Updated', problems: 'Rows with problems' },
  importRows: (n: number) => `Import ${rowsText(n)}`,
  unchanged: (n: number) => `${rowsText(n)} ${n === 1 ? 'has' : 'have'} no changes.`,
  moderatorNotice: (n: number) => `Price columns are ignored for Moderators. ${rowsText(n)} ${n === 1 ? 'has' : 'have'}`
    + ' a price or MRP that was not applied.',
  fixFile: 'Fix the file and choose it again. Nothing is imported until every row is valid.',
  success: (created: number, updated: number) => `Import complete: ${created} new, ${updated} updated.`,
  nothingToImport: 'This file changes nothing.',
  tryAgain: 'Try again',
  truncated: (shown: number, n: number) => `Showing the first ${shown} of ${n} rows with problems.`,
  /** Ticket 22.01 P7b: the note for rows whose derived price cells differ from today's values. */
  derivedNotice: (n: number) => `Derived price columns are for reference only. ${rowsText(n)} ${n === 1 ? 'has' : 'have'}`
    + " derived values that differ from today's prices; they were not imported.",
} as const;

/** "Nothing changed" leaves out the session tables, which change whenever a token is renewed (E2E plan §1). */
export const sessionTables = ['user_sessions', 'user_session_refresh_tokens'];

export type ImportProblemCode =
  'REQUIRED' | 'INVALID' | 'FORMULA' | 'UNKNOWN_PRODUCT' | 'DUPLICATE_ID' | 'KIND_MISMATCH' | 'UNKNOWN_CATEGORY'
  | 'STALE' | 'PRICE_REQUIRED' | 'PRICE_ABOVE_MRP' | 'MRP_NEEDS_PRICE';
export type ImportProblem = { row: number; column: ImportColumn | null; code: ImportProblemCode; product: string | null };
export type ImportReport = {
  applied: boolean; rows: number; created: number; updated: number; unchanged: number; priceCellsIgnored: number;
  derivedCellsIgnored: number; problemRows: number; problems: ImportProblem[];
};

const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The MIME type a browser would send for `name`: XLSX for `.xlsx`, otherwise CSV. */
function mimeFor(name: string): string {
  return /\.xlsx$/i.test(name) ? xlsxType : 'text/csv';
}

async function headersOf(actor: ApiActor | null): Promise<Record<string, string>> {
  return actor ? actor.authorization() : {};
}

/** `POST` preview with one `file` part; `actor` null sends no token. */
export async function previewImport(api: APIRequestContext, actor: ApiActor | null, name: string, buffer: Buffer,
                                    mimeType = mimeFor(name)): Promise<APIResponse> {
  return api.post(`${apiUrl}${importRoutes.preview}`, {
    headers: await headersOf(actor),
    multipart: { file: { name, mimeType, buffer } },
  });
}

/** `POST` apply with the `id` and `file` parts; `actor` null sends no token. */
export async function applyImport(api: APIRequestContext, actor: ApiActor | null, id: string, name: string, buffer: Buffer,
                                  mimeType = mimeFor(name)): Promise<APIResponse> {
  return api.post(`${apiUrl}${importRoutes.apply}`, {
    headers: await headersOf(actor),
    multipart: { id, file: { name, mimeType, buffer } },
  });
}

export type RawPart = { name: string; filename?: string; contentType?: string; body: Buffer | string };

/**
 * A hand-built multipart `POST` for repeated, extra, missing or filename-less parts, which Playwright's `multipart`
 * object cannot express; `query` adds URL parameters.
 */
export async function rawImport(api: APIRequestContext, actor: ApiActor | null, path: string, parts: readonly RawPart[],
                                query: Record<string, string> = {}): Promise<APIResponse> {
  const boundary = `t21-${randomUUID()}`;
  const buffers: Buffer[] = [];
  for (const part of parts) {
    buffers.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`
      + (part.filename !== undefined ? `; filename="${part.filename}"` : '') + '\r\n'
      + (part.contentType ? `Content-Type: ${part.contentType}\r\n` : '') + '\r\n'));
    buffers.push(Buffer.isBuffer(part.body) ? part.body : Buffer.from(part.body));
    buffers.push(Buffer.from('\r\n'));
  }
  buffers.push(Buffer.from(`--${boundary}--\r\n`));
  const search = new URLSearchParams(query).toString();
  return api.post(`${apiUrl}${path}${search ? `?${search}` : ''}`, {
    headers: { ...await headersOf(actor), 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    data: Buffer.concat(buffers),
  });
}

/**
 * Asserts a `200` report: no-store, a request id, the exact report and problem keys, and every field of `expected`
 * deep-equal. Returns the report.
 */
export async function expectReport(response: APIResponse, expected: Partial<ImportReport>): Promise<ImportReport> {
  expect(response.status(), await response.text()).toBe(200);
  expect(response.headers()['cache-control'], 'Cache-Control').toBe('no-store');
  expect(response.headers()['x-request-id'], 'X-Request-ID').toBeTruthy();
  const report = await response.json() as ImportReport;
  expect(Object.keys(report).sort()).toEqual(reportKeys);
  for (const problem of report.problems) expect(Object.keys(problem).sort()).toEqual(problemKeys);
  for (const [key, value] of Object.entries(expected)) expect(report[key as keyof ImportReport], key).toEqual(value);
  return report;
}

/** Asserts the error envelope: status, exactly `code`, `message`, `requestId`, the exact message, no-store, correlation. */
export async function expectImportError(response: APIResponse, status: number, code: ImportErrorCode): Promise<void> {
  expect(response.status(), await response.text()).toBe(status);
  const body = await response.json() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe(code);
  expect(body.message).toBe(code in importMessages
    ? importMessages[code as keyof typeof importMessages] : apiMessages[code as ApiErrorCode]);
  expect(typeof body.requestId).toBe('string');
  expect(response.headers()['x-request-id']).toBe(body.requestId);
  expect(response.headers()['cache-control']).toBe('no-store');
}

/** The file row that updates `product` to exactly its current values (a staff Product view); null becomes blank. */
export function exportRow(product: Product): Record<ImportColumn, string> {
  return row({
    id: product.id,
    version: String(product.version),
    kind: product.kind,
    name: product.name,
    brandName: product.brandName ?? '',
    genericName: product.genericName ?? '',
    dosageForm: product.dosageForm ?? '',
    manufacturer: product.manufacturer ?? '',
    category: product.categoryName,
    saleUnit: product.saleUnit,
    description: product.description ?? '',
    requireValidation: String(product.requireValidation),
    active: String(product.active),
    sellingPrice: product.sellingPrice ?? '',
    mrp: product.mrp ?? '',
  });
}

/** A synthetic Medicine create body: every default name of `medicineDraft` is replaced, so no real brand is used. */
export function syntheticMedicine(categoryId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return medicineDraft(categoryId, {
    name: `Synthmed ${token()}`, brandName: `Synthbrand ${token()}`, genericName: 'Synthetic generic',
    manufacturer: 'Synthetic Labs', dosageForm: 'Tablet 5 mg', saleUnit: 'Strip of 10 tablets', ...overrides,
  });
}

/** A create row for a Medicine in the Category named `category`; `values` overrides any cell, the name included. */
export function newMedicineRow(category: string, values: ImportRow = {}): ImportRow {
  return {
    kind: 'MEDICINE', name: `Import new medicine ${token()}`, genericName: 'Synthetic generic', dosageForm: 'Tablet 5 mg',
    manufacturer: 'Synthetic Labs', category, saleUnit: 'Strip of 10 tablets', requireValidation: 'false', ...values,
  };
}

/** A create row for Equipment in the Category named `category`; `values` overrides any cell, the name included. */
export function newEquipmentRow(category: string, values: ImportRow = {}): ImportRow {
  return {
    kind: 'EQUIPMENT', name: `Import new device ${token()}`, manufacturer: 'Synthetic Devices', category,
    saleUnit: '1 piece', requireValidation: 'false', ...values,
  };
}

/** The standard `twoNew` rows (E2E plan §2): one Medicine and one Equipment, `active` blank, review off. */
export function twoNew(category: string, prefix = 'Import new'): { names: string[]; rows: ImportRow[] } {
  const names = [`${prefix} medicine ${token()}`, `${prefix} equipment ${token()}`];
  return { names, rows: [newMedicineRow(category, { name: names[0] }), newEquipmentRow(category, { name: names[1] })] };
}

/** An update row from a fresh read of the Product with `changes` applied (`updateP1(name)` when given a name). */
export async function freshRow(actor: ApiActor, productId: string, changes: ImportRow = {}): Promise<ImportRow> {
  return { ...exportRow(await getProduct(actor, productId)), ...changes };
}

/** The staff list entries named exactly `name` (the search may also match longer names). */
export async function productsNamed(actor: ApiActor, name: string): Promise<ProductSummary[]> {
  return (await listProducts(actor, { q: name, size: 50 })).items.filter((item) => item.name === name);
}

/** The one staff list entry named exactly `name`. */
export async function onlyProduct(actor: ApiActor, name: string): Promise<ProductSummary> {
  const found = await productsNamed(actor, name);
  expect(found, `exactly one Product named ${name}`).toHaveLength(1);
  return found[0];
}

/** The one Product named exactly `name`, read in full. */
export async function onlyProductNamed(actor: ApiActor, name: string): Promise<Product> {
  return getProduct(actor, (await onlyProduct(actor, name)).id);
}

function tableExists(schema: string, table: string): boolean {
  return psql(`SELECT to_regclass('${schema}.${table}') IS NOT NULL;`) === 't';
}

/**
 * Row counts of `products`, `product_changes` and `catalog_imports` in this run's schema; a missing table counts -1,
 * so a test before the migration fails on its assertion rather than here.
 */
export function importCounts(): { products: number; productChanges: number; catalogImports: number } {
  const schema = checkedTarget('importCounts');
  const count = (table: string) =>
    (tableExists(schema, table) ? Number(psql(`SELECT count(*) FROM ${schema}.${table};`)) : -1);
  return { products: count('products'), productChanges: count('product_changes'), catalogImports: count('catalog_imports') };
}

/** One `catalog_imports` row as stored (column names as keys), or null when there is none or no such table. */
export function catalogImportRow(id: string): Record<string, unknown> | null {
  const schema = checkedTarget('catalogImportRow');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('Not an import id');
  if (!tableExists(schema, 'catalog_imports')) return null;
  return JSON.parse(psql(`SELECT coalesce((SELECT row_to_json(c) FROM ${schema}.catalog_imports c`
    + ` WHERE id = '${id}'), 'null'::json);`)) as Record<string, unknown> | null;
}

export async function openImport(page: Page): Promise<void> {
  await page.goto('/staff/products/import');
}

/** The Import page's controls, by the names of the plan T3 UI rules. */
export function importPage(page: Page) {
  const tile = (label: string): { root: Locator; value: Locator } => {
    const root = page.locator('.kpi').filter({ has: page.locator('.label', { hasText: new RegExp(`^${label}$`) }) });
    return { root, value: root.locator('.value') };
  };
  return {
    heading: page.getByRole('heading', { level: 1, name: importCopy.heading }),
    template: page.getByRole('link', { name: importCopy.template }),
    choose: page.getByRole('button', { name: literal(importCopy.choose) }),
    /** The chosen file's name as shown beside Remove. */
    fileName: (name: string) => page.getByText(name, { exact: true }),
    remove: page.getByRole('button', { name: importCopy.remove, exact: true }),
    tile,
    notice: page.locator('.alert-warn'),
    /** Ticket 22.01's plain note line about ignored derived price cells (not an alert). */
    derivedNote: page.locator('p.small.muted').filter({ hasText: /^Derived price columns are for reference only\./ }),
    problems: page.getByRole('table'),
    importButton: page.getByRole('button', { name: /^Import \d+ rows?$/ }),
    status: page.locator('[role=status]'),
    alert: page.locator('[role=alert]'),
    result: page.locator('[role=alert], [role=status]').filter({ hasText: /Import complete: \d+ new, \d+ updated\./ }),
  };
}

/** Chooses a file through the page's file button: clicks it while waiting for the file chooser, then sets the bytes. */
export async function chooseFile(page: Page, name: string, buffer: Buffer, mimeType = mimeFor(name)): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), importPage(page).choose.click()]);
  await chooser.setFiles({ name, mimeType, buffer });
}

/** Chooses a file from whatever state the page is in: a shown file is removed first. */
export async function chooseFresh(page: Page, name: string, buffer: Buffer, mimeType?: string): Promise<void> {
  const ui = importPage(page);
  if (await ui.remove.isVisible()) await ui.remove.click();
  await chooseFile(page, name, buffer, mimeType);
}

/** Chooses a file (removing a shown one first) and waits until the preview tiles show. */
export async function previewFile(page: Page, name: string, buffer: Buffer, mimeType?: string): Promise<void> {
  await chooseFresh(page, name, buffer, mimeType);
  await expect(importPage(page).tile(importCopy.tiles.created).value).toBeVisible();
}

/** Asserts the three preview tiles: New, Updated and Rows with problems. */
export async function expectTiles(page: Page, created: number, updated: number, problems: number): Promise<void> {
  const ui = importPage(page);
  await expect(ui.tile(importCopy.tiles.created).value).toHaveText(String(created));
  await expect(ui.tile(importCopy.tiles.updated).value).toHaveText(String(updated));
  await expect(ui.tile(importCopy.tiles.problems).value).toHaveText(String(problems));
}
