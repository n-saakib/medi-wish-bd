import type { APIResponse } from '@playwright/test';
import {
  activeProduct, createCategory, createProduct, equipmentDraft, expect, getProduct, listProducts, priceProduct, token,
  type ApiActor, type Category, type Product, type ProductSummary,
} from './catalogSupport';
import {
  derivedOf, expectedDerived, exportFile, fileRows, HEADERS, type ExportedRows, type ExportFormat,
} from './catalogExportSupport';
import { csv, xlsx, type ImportRow, type XlsxOptions } from './catalogImportFixtures';
import { syntheticMedicine, type ImportReport } from './catalogImportSupport';
import { allDiscounts, assertAwayFromDhakaMidnight, discountApi, discountDraft, type Discount } from './discountSupport';

/**
 * Ticket 22.01 (derived price and Discount export columns) end-to-end helpers: fixture F4 made through the real API,
 * the staff-list comparison, tamper and rebuild helpers for re-import files, and price and Discount snapshots. Browser
 * test plan §3.3. Not a spec.
 */

export type F4Key = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';
export const f4Keys: F4Key[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

/**
 * The hard-coded derived cells of F4 (test plan §3.3), independent of any production code: A's Product 10 % beats the
 * Category's flat 5.00; C is unpriced; D has no Discount; E's 12.50 × 13 % = 1.625 rounds HALF_UP to 1.63; the
 * inactive F still gets the Category Discount; G's 4.00 is below the flat 5.00, so that Discount is skipped.
 */
export const f4Expected: Record<F4Key, string[]> = {
  a: ['90.00', 'PRODUCT', 'PERCENTAGE', '10', '10.00'],
  b: ['45.00', 'CATEGORY', 'FLAT', '5.00', '5.00'],
  c: ['', '', '', '', ''],
  d: ['80.00', '', '', '', ''],
  e: ['10.87', 'PRODUCT', 'PERCENTAGE', '13', '1.63'],
  f: ['25.00', 'CATEGORY', 'FLAT', '5.00', '5.00'],
  g: ['4.00', '', '', '', ''],
};

export type F4 = {
  mark: string;
  p: Category;
  q: Category;
  products: Record<F4Key, Product>;
  discounts: { da: Discount; dp: Discount; de: Discount };
  expected: Record<F4Key, string[]>;
};

function equipment(categoryId: string, name: string): Record<string, unknown> {
  return equipmentDraft(categoryId, { name, manufacturer: 'Synthetic Devices' });
}

/**
 * Fixture F4 (test plan §3.3), created by `admin` one call at a time (the API's connection pool is 4): categories
 * `Derived P <mark>` and `Derived Q <mark>`, seven Products whose names carry `mark` and sort A … G, and three Discounts
 * starting today with no end. Every Product is re-read after the Discounts exist.
 */
export async function createF4(admin: ApiActor): Promise<F4> {
  assertAwayFromDhakaMidnight();
  const mark = token();
  const p = await createCategory(admin, `Derived P ${mark}`);
  const q = await createCategory(admin, `Derived Q ${mark}`);
  const name = (key: F4Key) => `Derived ${key.toUpperCase()} ${mark}`;
  const a = await activeProduct(admin, syntheticMedicine(p.id, { name: name('a') }), '100.00', '120.00');
  const b = await activeProduct(admin, syntheticMedicine(p.id, { name: name('b') }), '50.00');
  const c = await createProduct(admin, equipment(p.id, name('c')));
  const d = await activeProduct(admin, syntheticMedicine(q.id, { name: name('d') }), '80.00');
  const e = await activeProduct(admin, syntheticMedicine(q.id, { name: name('e') }), '12.50');
  const f = await priceProduct(admin, await createProduct(admin, syntheticMedicine(p.id, { name: name('f') })), '30.00');
  const g = await activeProduct(admin, equipment(p.id, name('g')), '4.00');

  const discounts = discountApi(admin);
  const da = await discounts.create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
  const dp = await discounts.create(discountDraft('CATEGORY', p.id, { kind: 'FLAT', value: '5.00' }));
  const de = await discounts.create(discountDraft('PRODUCT', e.id, { kind: 'PERCENTAGE', value: '13' }));

  const created: Record<F4Key, Product> = { a, b, c, d, e, f, g };
  const products = {} as Record<F4Key, Product>;
  for (const key of f4Keys) products[key] = await getProduct(admin, created[key].id);
  return { mark, p, q, products, discounts: { da, dp, de }, expected: f4Expected };
}

/** Asserts the 20-column header: the positive control of every downloaded or exported file. */
export function expect20(file: { header: string[] }): void {
  expect(file.header, 'the 20-column export header (fails until Ticket 22.01 exists)').toEqual(HEADERS);
}

export type ExportedFile = ExportedRows & { bytes: Buffer; fileName: string; response: APIResponse };

/**
 * One export by `actor` that must answer `200` with the 20-column header (`expect20`); returns the parsed rows, the
 * exact bytes and the `Content-Disposition` file name.
 */
export async function exportedFile(actor: ApiActor, format: ExportFormat, query: Record<string, string>):
  Promise<ExportedFile> {
  const response = await exportFile(actor, format, query);
  expect(response.status(), `${format} export ${JSON.stringify(query)}`).toBe(200);
  const bytes = await response.body();
  const parsed = fileRows(bytes, format);
  expect20(parsed);
  const fileName = /filename="([^"]+)"/.exec(response.headers()['content-disposition'] ?? '')?.[1] ?? '';
  return { ...parsed, bytes, fileName, response };
}

/** "The staff Product list" of AC2: every page of `listProducts(actor, { q: mark, size: 50, ...filter })`, by id. */
export async function listedByMark(actor: ApiActor, mark: string, filter: Record<string, string> = {}):
  Promise<Map<string, ProductSummary>> {
  const listed = new Map<string, ProductSummary>();
  for (let page = 0; page < 50; page += 1) {
    const result = await listProducts(actor, { q: mark, size: 50, ...filter, page });
    for (const item of result.items) listed.set(item.id, item);
    if ((page + 1) * result.size >= result.totalItems) return listed;
  }
  throw new Error('More Product pages than expected');
}

/** Every listed Product's derived cells in `file` equal its list entry's, and the file holds no other ids. */
export function expectDerivedMatchesList(file: { rows: string[][]; byId: Map<string, string[]> },
                                         listed: Map<string, ProductSummary>): void {
  expect(file.rows.map((row) => row[0]).sort(), 'the file holds exactly the listed Products').toEqual([...listed.keys()].sort());
  for (const [id, item] of listed) {
    expect(derivedOf(file.byId.get(id)!), `derived cells of ${item.name}`).toEqual(expectedDerived(item));
  }
}

/** Parsed rows as import records keyed by the exact header strings. */
export function asRecords(header: string[], rows: string[][]): ImportRow[] {
  return rows.map((row) => Object.fromEntries(header.map((name, index) => [name, row[index] ?? ''])));
}

/** Copies `records` and sets the given cells of the records whose `id` is a key of `edits`. */
export function tamper(records: ImportRow[], edits: Record<string, ImportRow>): ImportRow[] {
  for (const id of Object.keys(edits)) {
    if (!records.some((record) => record.id === id)) throw new Error(`No record with id ${id}`);
  }
  return records.map((record) => ({ ...record, ...(edits[record.id ?? ''] ?? {}) }));
}

/**
 * Rebuilds an import file from `records` with the exact `header`: a CSV with the BOM (exported text cells keep their one
 * leading `'`, which the import strips) or an XLSX with the given builder options.
 */
export function rebuild(format: ExportFormat, header: readonly string[], records: readonly ImportRow[],
                        options: XlsxOptions = {}): Buffer {
  return format === 'csv' ? csv(records, { header, bom: true }) : xlsx(records, { ...options, header });
}

/** No problem of an import report names a `derived.*` column. */
export function expectNoDerivedProblem(report: ImportReport): void {
  const derived = report.problems.filter((problem) => String(problem.column ?? '').toLowerCase().startsWith('derived.'));
  expect(derived, 'no problem names a derived column').toEqual([]);
}

/**
 * The ACTIVE and SCHEDULED Discounts whose id or target id is in `ids`, sorted by id, as deep copies (version
 * included). `productCount` is left out: it counts the Category's Products, which a test may change without touching
 * any Discount.
 */
export async function discountSnapshot(admin: ApiActor, ids: readonly string[]): Promise<Omit<Discount, 'productCount'>[]> {
  const all = [...await allDiscounts(admin, 'ACTIVE'), ...await allDiscounts(admin, 'SCHEDULED')];
  return all
    .filter((discount) => ids.includes(discount.id) || ids.includes(discount.targetId))
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((discount) => {
      const copy = structuredClone(discount) as Partial<Discount>;
      delete copy.productCount;
      return copy as Omit<Discount, 'productCount'>;
    });
}

export type PriceState = Pick<Product, 'sellingPrice' | 'mrp' | 'effectivePrice' | 'appliedDiscount' | 'version'>
  & { priceChanges: number };

/** Per Product id: the prices, the applied Discount, the version and the number of `PRICE_CHANGED` history entries. */
export async function priceSnapshot(admin: ApiActor, products: readonly { id: string }[]): Promise<Record<string, PriceState>> {
  const snapshot: Record<string, PriceState> = {};
  for (const { id } of products) {
    const product = await getProduct(admin, id);
    snapshot[id] = {
      sellingPrice: product.sellingPrice,
      mrp: product.mrp,
      effectivePrice: product.effectivePrice,
      appliedDiscount: structuredClone(product.appliedDiscount),
      version: product.version,
      priceChanges: product.history.filter((entry) => entry.changeType === 'PRICE_CHANGED').length,
    };
  }
  return snapshot;
}

/** Every id an F4 snapshot covers: both categories and all seven Products. */
export function f4Ids(f4: F4): string[] {
  return [f4.p.id, f4.q.id, ...f4Keys.map((key) => f4.products[key].id)];
}
