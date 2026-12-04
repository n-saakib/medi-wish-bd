import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import {
  activeProduct, createCategory, expect, expectApiError, getProduct, priceProduct, test, token, updateProduct,
  type ApiActor, type Product,
} from './catalogSupport';
import {
  anonymousExport, cellOf, DERIVED_HEADERS, demote, derivedOf, expectedDerived, expectExportWorks, exportFile,
  exportPath, HEADERS, parseXlsx, revokeSessions, sendWithBearer, STORED_HEADERS, type ExportFormat,
} from './catalogExportSupport';
import {
  asRecords, createF4, discountSnapshot, expect20, expectDerivedMatchesList, expectNoDerivedProblem, exportedFile, f4Ids,
  f4Keys, listedByMark, priceSnapshot, rebuild, tamper, type F4, type F4Key,
} from './catalogExportDerivedSupport';
import type { ImportRow } from './catalogImportFixtures';
import {
  applyImport, expectImportError, expectReport, importCounts, newEquipmentRow, onlyProductNamed, previewImport,
  syntheticMedicine, type ImportReport,
} from './catalogImportSupport';
import {
  assertAwayFromDhakaMidnight, dhakaToday, dhakaTomorrow, discountApi, discountDraft,
} from './discountSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 22.01 derived price and Discount columns through the real API (browser test plan §5.1–5.3,
 * E2E-2201-01 … 19). Every test starts with a positive control that holds only once 22.01 exists: an export with the
 * 20-column header (`expectExportWorks` or `exportedFile`). Each test makes its own fixture F4 (or smaller data) with a
 * unique mark and selects its rows by `q = mark` or `categoryId`.
 */

const formats: ExportFormat[] = ['csv', 'xlsx'];
const tags = (task: string, ...extra: string[]) => ({ tag: ['@t2201', `@t2201-${task}`, ...extra] });
const noDiscount = (price: string) => [price, '', '', '', ''];
const cleanReport = { problemRows: 0, problems: [], priceCellsIgnored: 0 };

/** The row of `product` in `file`; fails when the file has none. */
function rowOf(file: { byId: Map<string, string[]> }, product: Product): string[] {
  const row = file.byId.get(product.id);
  expect(row, `a row for ${product.name}`).toBeDefined();
  return row!;
}

/** Exports `q = mark` as `actor` and checks its derived cells against `actor`'s own staff list; returns the file. */
async function exportMatchingList(actor: ApiActor, f4: F4, format: ExportFormat = 'csv') {
  const file = await exportedFile(actor, format, { q: f4.mark });
  expectDerivedMatchesList(file, await listedByMark(actor, f4.mark));
  return file;
}

/** A preview that answers `200` with the given report fields and no problem in a derived column. */
async function previewReport(response: APIResponse, expected: Partial<ImportReport>): Promise<ImportReport> {
  const report = await expectReport(response, expected);
  expectNoDerivedProblem(report);
  return report;
}

/** 1-based sheet row of the Product `product` in the exported rows (header is row 1). */
function sheetRow(rows: string[][], product: Product): number {
  const index = rows.findIndex((row) => row[0] === product.id);
  expect(index, `${product.name} is in the file`).toBeGreaterThanOrEqual(0);
  return index + 2;
}

// ---- §5.1 export content ----

test('E2E-2201-01 a CSV export has the five derived columns after the stored ones, with the fixed names',
  tags('T2'), async ({ actors }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    await expectExportWorks(admin, { q: f4.mark });
    const file = await exportedFile(admin, 'csv', { q: f4.mark });
    expect(file.header).toEqual(HEADERS);
    expect(file.header.slice(0, 15)).toEqual(STORED_HEADERS);
    expect(file.header.slice(15)).toEqual(DERIVED_HEADERS);
    for (const name of file.header.slice(file.header.indexOf('mrp') + 1)) expect(name.startsWith('derived.'), name).toBe(true);
    expect(file.rows).toHaveLength(7);
    for (const row of file.rows) expect(row).toHaveLength(20);
  });

test('E2E-2201-02 an XLSX export has the same derived columns, in string cells', tags('T2'), async ({ actors }) => {
  const admin = await actors('admin');
  const f4 = await createF4(admin);
  const fromCsv = await expectExportWorks(admin, { q: f4.mark });
  const response = await exportFile(admin, 'xlsx', { q: f4.mark });
  expect(response.status()).toBe(200);
  const parsed = parseXlsx(await response.body());
  expect(parsed.sheetName).toBe('Products');
  const [header, ...rows] = parsed.rows;
  expect(header).toEqual(HEADERS);
  expect(rows).toHaveLength(7);
  for (const row of rows) expect(row).toHaveLength(20);
  expect([...parsed.cellTypes].filter((type) => type !== 's' && type !== 'inlineStr')).toEqual([]);
  expect(parsed.formulaCount).toBe(0);
  // F4 has no guarded text, so both formats hold the same cells.
  expect(rows).toEqual(fromCsv.rows);
});

test('E2E-2201-03 every derived value equals the staff Product list and the hard-coded expectation',
  tags('T5'), async ({ actors }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    await expectExportWorks(admin, { q: f4.mark });
    const detailA = await getProduct(admin, f4.products.a.id);
    const detailE = await getProduct(admin, f4.products.e.id);
    for (const format of formats) {
      const file = await exportMatchingList(admin, f4, format);
      for (const key of f4Keys) expect(derivedOf(rowOf(file, f4.products[key])), `${format} ${key}`).toEqual(f4.expected[key]);
      expect(derivedOf(rowOf(file, detailA))).toEqual(expectedDerived(detailA));
      expect(derivedOf(rowOf(file, detailE))).toEqual(expectedDerived(detailE));
    }
  });

test('E2E-2201-04 empty derived cells are empty', tags('T2'), async ({ actors }) => {
  const admin = await actors('admin');
  const f4 = await createF4(admin);
  await expectExportWorks(admin, { q: f4.mark });
  for (const format of formats) {
    const file = await exportedFile(admin, format, { q: f4.mark });
    expect(derivedOf(rowOf(file, f4.products.c)), format).toEqual(['', '', '', '', '']);
    expect(derivedOf(rowOf(file, f4.products.d)), format).toEqual(noDiscount('80.00'));
    expect(derivedOf(rowOf(file, f4.products.g)), format).toEqual(noDiscount('4.00'));
    // Only derived cells: a stored `version` is legitimately `0`.
    for (const row of file.rows) {
      for (const cell of derivedOf(row)) expect(['null', 'undefined', '0', '0.00'], `${format} ${row[0]}`).not.toContain(cell);
    }
  }
});

test('E2E-2201-05 the greatest Discount wins, an over-price Discount is skipped, rounding is exact',
  tags('T5', '@cross-16-2201'), async ({ actors }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a, b, e, g } = f4.products;
    await expectExportWorks(admin, { q: f4.mark });
    const before = await exportMatchingList(admin, f4);
    expect(derivedOf(rowOf(before, a))).toEqual(['90.00', 'PRODUCT', 'PERCENTAGE', '10', '10.00']);
    expect(derivedOf(rowOf(before, g))).toEqual(noDiscount('4.00'));
    expect(derivedOf(rowOf(before, e))).toEqual(['10.87', 'PRODUCT', 'PERCENTAGE', '13', '1.63']);
    expect(cellOf(before.header, rowOf(before, e), 'derived.discountValue')).toBe('13');

    await discountApi(admin).update(f4.discounts.dp, { kind: 'FLAT', value: '15.00' });
    const after = await exportMatchingList(admin, f4);
    expect(derivedOf(rowOf(after, a))).toEqual(['85.00', 'CATEGORY', 'FLAT', '15.00', '15.00']);
    expect(derivedOf(rowOf(after, b))).toEqual(['35.00', 'CATEGORY', 'FLAT', '15.00', '15.00']);
    expect(derivedOf(rowOf(after, g))).toEqual(noDiscount('4.00'));
  });

test('E2E-2201-06 the file follows Discount changes on the next export', tags('T5', '@cross-16-2201'),
  async ({ actors }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a, d } = f4.products;
    const discounts = discountApi(admin);
    await expectExportWorks(admin, { q: f4.mark });
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), a))).toEqual(f4.expected.a);

    const da2 = await discounts.update(f4.discounts.da, { value: '20' });
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), a))).toEqual(['80.00', 'PRODUCT', 'PERCENTAGE', '20', '20.00']);

    await discounts.end(da2);
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), a))).toEqual(['95.00', 'CATEGORY', 'FLAT', '5.00', '5.00']);

    assertAwayFromDhakaMidnight();
    await discounts.create(discountDraft('PRODUCT', d.id, { kind: 'FLAT', value: '10.00', startsOn: dhakaTomorrow() }));
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), d))).toEqual(noDiscount('80.00'));
  });

test('E2E-2201-07 catalog and price changes move the derived values', tags('T5', '@cross-14-2201'),
  async ({ actors }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const f4 = await createF4(admin);
    const { b, c, d } = f4.products;
    const priceChanges = (product: Product) => product.history.filter((entry) => entry.changeType === 'PRICE_CHANGED').length;
    await expectExportWorks(admin, { q: f4.mark });

    // A Moderator edits catalog fields, not pricing: moving B to Q drops the Category Discount.
    await updateProduct(moderator, b, { categoryId: f4.q.id });
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), b))).toEqual(noDiscount('50.00'));
    expect(priceChanges(await getProduct(admin, b.id)), 'no new PRICE_CHANGED entry for B').toBe(priceChanges(b));

    await priceProduct(admin, d, '70.00');
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), d))).toEqual(noDiscount('70.00'));

    await priceProduct(admin, c, '20.00');
    expect(derivedOf(rowOf(await exportMatchingList(admin, f4), c))).toEqual(['15.00', 'CATEGORY', 'FLAT', '5.00', '5.00']);
  });

test('E2E-2201-08 values are for the same Asia/Dhaka business date as the list', tags('T5', '@cross-16-2201'),
  async ({ actors }) => {
    assertAwayFromDhakaMidnight();
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { d, e } = f4.products;
    const discounts = discountApi(admin);
    await expectExportWorks(admin, { q: f4.mark });

    const file = await exportMatchingList(admin, f4);
    expect(file.fileName).toBe(`medi-wish-catalog-${dhakaToday().replaceAll('-', '')}.csv`);

    await discounts.create(discountDraft('CATEGORY', f4.q.id, { kind: 'FLAT', value: '2.00', startsOn: dhakaTomorrow() }));
    const tomorrow = await exportMatchingList(admin, f4);
    expect(derivedOf(rowOf(tomorrow, d))).toEqual(noDiscount('80.00'));
    expect(derivedOf(rowOf(tomorrow, e))).toEqual(f4.expected.e);

    await discounts.create(discountDraft('CATEGORY', f4.q.id, { kind: 'FLAT', value: '1.00', startsOn: dhakaToday() }));
    const today = await exportMatchingList(admin, f4);
    expect(derivedOf(rowOf(today, d))).toEqual(['79.00', 'CATEGORY', 'FLAT', '1.00', '1.00']);
    expect(derivedOf(rowOf(today, e)), 'E keeps DE: 1.63 > 1.00').toEqual(f4.expected.e);
  });

test('E2E-2201-09 derived cells keep exact decimals and text columns are still guarded', tags('T5', '@security'),
  async ({ actors }) => {
    assertAwayFromDhakaMidnight();
    const admin = await actors('admin');
    const category = await createCategory(admin, `Derived decimals ${token()}`);
    const query = { categoryId: category.id };
    await expectExportWorks(admin, query);
    const formula = await activeProduct(admin, syntheticMedicine(category.id, { name: '=1+1' }), '9.99');
    const dash = await activeProduct(admin, syntheticMedicine(category.id, { name: '-Dash' }), '100.00');
    await discountApi(admin).create(discountDraft('PRODUCT', formula.id, { kind: 'FLAT', value: '0.99' }));
    await discountApi(admin).create(discountDraft('PRODUCT', dash.id, { kind: 'PERCENTAGE', value: '8' }));

    const expected = {
      [formula.id]: ['9.00', 'PRODUCT', 'FLAT', '0.99', '0.99'],
      [dash.id]: ['92.00', 'PRODUCT', 'PERCENTAGE', '8', '8.00'],
    };
    const names = { csv: { [formula.id]: "'=1+1", [dash.id]: "'-Dash" }, xlsx: { [formula.id]: '=1+1', [dash.id]: '-Dash' } };
    for (const format of formats) {
      const file = await exportedFile(admin, format, query);
      expect(file.rows).toHaveLength(2);
      for (const row of file.rows) {
        expect(cellOf(file.header, row, 'name'), format).toBe(names[format][row[0]]);
        expect(derivedOf(row), format).toEqual(expected[row[0]]);
        expect(cellOf(file.header, row, 'derived.effectivePrice')).toMatch(/^\d{1,7}\.\d{2}$/);
        expect(cellOf(file.header, row, 'derived.discountSaving')).toMatch(/^\d{1,7}\.\d{2}$/);
        expect(cellOf(file.header, row, 'derived.discountValue')).toMatch(/^\d+(\.\d+)?$/);
      }
    }
  });

test('E2E-2201-10 filters choose rows but never change their values', tags('T5'), async ({ actors }) => {
  const admin = await actors('admin');
  const f4 = await createF4(admin);
  await expectExportWorks(admin, { q: f4.mark });
  const reference = await exportedFile(admin, 'csv', { q: f4.mark });
  expect(reference.rows).toHaveLength(7);
  const filters: Record<string, string>[] = [
    { categoryId: f4.q.id }, { status: 'INACTIVE' }, { status: 'NEEDS_PRICE' }, { status: 'ACTIVE' },
  ];
  // Pinned, because the export and the list share one query: a filter bug would otherwise pass in both.
  const expectedKeys: F4Key[][] = [['d', 'e'], ['f'], ['c'], ['a', 'b', 'd', 'e', 'g']];
  for (const [index, filter] of filters.entries()) {
    const file = await exportedFile(admin, 'csv', { q: f4.mark, ...filter });
    const listed = await listedByMark(admin, f4.mark, filter);
    expect([...listed.keys()].sort(), JSON.stringify(filter))
      .toEqual(expectedKeys[index].map((key) => f4.products[key].id).sort());
    expect(file.rows.map((row) => row[0]), JSON.stringify(filter)).toEqual([...listed.keys()]);
    for (const row of file.rows) {
      expect(derivedOf(row), `${JSON.stringify(filter)} ${row[0]}`).toEqual(derivedOf(reference.byId.get(row[0])!));
    }
  }
});

// ---- §5.2 authorization ----

test('E2E-2201-11 a Moderator gets the same derived values the staff routes already show it, and nothing more',
  tags('T6', '@security'), async ({ actors }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const f4 = await createF4(admin);
    await expectExportWorks(admin, { q: f4.mark });
    const moderatorList = await listedByMark(moderator, f4.mark);
    for (const format of formats) {
      const fromModerator = await exportedFile(moderator, format, { q: f4.mark });
      const fromAdmin = await exportedFile(admin, format, { q: f4.mark });
      expect(fromModerator.rows, format).toEqual(fromAdmin.rows);
      expectDerivedMatchesList(fromModerator, moderatorList);
    }
  });

test('E2E-2201-12 the 20-column file is refused exactly like the export always was',
  tags('T6', '@security', '@cross-08-2201'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const query = { q: f4.mark };
    await expectExportWorks(admin, query);
    const customer = await actors('customer');
    const deliveryPerson = await actors('deliveryPerson');
    const refusals: { who: string; response: APIResponse; status: number; code: 'AUTHENTICATION_REQUIRED' | 'ACCESS_DENIED' }[] = [
      { who: 'anonymous', response: await anonymousExport(api, 'csv', query), status: 401, code: 'AUTHENTICATION_REQUIRED' },
      { who: 'customer', response: await exportFile(customer, 'csv', query), status: 403, code: 'ACCESS_DENIED' },
      { who: 'deliveryPerson', response: await exportFile(deliveryPerson, 'csv', query), status: 403, code: 'ACCESS_DENIED' },
    ];
    // Each captured token is sent at once, well inside the test API's 10-second token lifetime.
    const demoted = await actors('admin');
    await expectExportWorks(demoted, query);
    const demotedBearer = await demoted.authorization();
    demote(demoted.username);
    refusals.push({ who: 'demoted Admin', response: await sendWithBearer(api, demotedBearer, exportPath('csv', query)),
      status: 403, code: 'ACCESS_DENIED' });
    const revoked = await actors('admin');
    await expectExportWorks(revoked, query);
    const revokedBearer = await revoked.authorization();
    revokeSessions(revoked.username);
    refusals.push({ who: 'revoked Admin', response: await sendWithBearer(api, revokedBearer, exportPath('csv', query)),
      status: 401, code: 'AUTHENTICATION_REQUIRED' });

    const secrets = ['90.00', '10.87', 'derived.', ...f4Keys.map((key) => f4.products[key].name)];
    for (const { who, response, status, code } of refusals) {
      const text = await response.text();
      expect(response.headers()['content-type'], who).toContain('application/json');
      expect(response.headers()['content-disposition'], who).toBeUndefined();
      for (const secret of secrets) expect(text.includes(secret), `${who} body holds ${secret}`).toBe(false);
      await expectApiError(response, status, code);
    }
  });

// ---- §5.3 import cannot use the derived columns ----

test('E2E-2201-13 an exported file with Discounts imports again unchanged, for both roles and formats',
  tags('T5', '@regression', '@cross-21-2201'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const f4 = await createF4(admin);
    const products = f4Keys.map((key) => f4.products[key]);
    await expectExportWorks(admin, { q: f4.mark });
    const prices = await priceSnapshot(admin, products);
    const discounts = await discountSnapshot(admin, f4Ids(f4));
    const unchanged = { rows: 7, unchanged: 7, created: 0, updated: 0, derivedCellsIgnored: 0, ...cleanReport };

    let last: { actor: ApiActor; id: string; name: string; bytes: Buffer; report: ImportReport } | undefined;
    for (const actor of [admin, moderator]) {
      for (const format of formats) {
        const file = await exportedFile(actor, format, { q: f4.mark });
        const name = `derived-roundtrip.${format}`;
        await previewReport(await previewImport(api, actor, name, file.bytes), { ...unchanged, applied: false });
        const id = randomUUID();
        const report = await previewReport(await applyImport(api, actor, id, name, file.bytes), { ...unchanged, applied: true });
        last = { actor, id, name, bytes: file.bytes, report };
      }
    }
    const replay = await expectReport(await applyImport(api, last!.actor, last!.id, last!.name, last!.bytes),
      { derivedCellsIgnored: 0 });
    expect(replay).toEqual(last!.report);
    expect(await priceSnapshot(admin, products)).toEqual(prices);
    expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
  });

/** E2E-2201-14 and -15: tampered derived cells plus one real edit, previewed, applied and replayed by `actor`. */
async function tamperedImport(api: Parameters<typeof previewImport>[0], admin: ApiActor, actor: ApiActor,
                              format: ExportFormat): Promise<void> {
  const f4 = await createF4(admin);
  const { a, b } = f4.products;
  const products = f4Keys.map((key) => f4.products[key]);
  const file = await exportedFile(actor, format, { q: f4.mark });
  await previewReport(await previewImport(api, actor, `untouched.${format}`, file.bytes), { derivedCellsIgnored: 0 });

  const prices = await priceSnapshot(admin, products);
  const discounts = await discountSnapshot(admin, f4Ids(f4));
  const description = `Changed ${f4.mark}`;
  const records = tamper(asRecords(file.header, file.rows), {
    [a.id]: { 'derived.effectivePrice': '1.00', 'derived.discountSaving': '99.00', 'derived.discountKind': 'FLAT', description },
    [b.id]: { 'derived.discountTargetType': 'PRODUCT', 'derived.discountValue': '50' },
    // Only the letter case differs: enum names compare ignoring case, so F is not counted.
    [f4.products.f.id]: { 'derived.discountTargetType': 'category', 'derived.discountKind': 'flat' },
  });
  // In XLSX the derived money cells become numbers written as Excel writes them (45, not 45.00), so the unedited
  // rows read back as 45, 80, 10 …: only a numeric comparison keeps the count at 2 (A and B).
  const money = ['derived.effectivePrice', 'derived.discountSaving'] as const;
  const written = format === 'xlsx'
    ? records.map((record) => ({ ...record, ...Object.fromEntries(money.map((column) =>
      [column, record[column] ? String(Number(record[column])) : record[column]])) }))
    : records;
  const bytes = rebuild(format, file.header, written, format === 'xlsx' ? { numericCells: [...money] } : {});
  const name = `derived-tampered.${format}`;
  const expected = { rows: 7, created: 0, updated: 1, unchanged: 6, derivedCellsIgnored: 2, ...cleanReport };

  const countsBefore = importCounts();
  await previewReport(await previewImport(api, actor, name, bytes), { ...expected, applied: false });
  const id = randomUUID();
  const applied = await previewReport(await applyImport(api, actor, id, name, bytes), { ...expected, applied: true });

  const after = await getProduct(admin, a.id);
  expect(after.description).toBe(description);
  expect(await priceSnapshot(admin, products)).toEqual({ ...prices, [a.id]: { ...prices[a.id], version: prices[a.id].version + 1 } });
  expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
  expect(importCounts().productChanges, 'exactly one new product change (A\'s description)').toBe(countsBefore.productChanges + 1);

  // The replay returns the stored count: with DP at 15.00 flat, a recount would also flag F's untouched 25.00 (3).
  await discountApi(admin).update(f4.discounts.dp, { kind: 'FLAT', value: '15.00' });
  const replay = await expectReport(await applyImport(api, actor, id, name, bytes), { derivedCellsIgnored: 2 });
  expect(replay).toEqual(applied);
}

test('E2E-2201-14 edited derived cells cannot change a price or a Discount (Admin, CSV)', tags('T5', '@security'),
  async ({ actors, api }) => {
    const admin = await actors('admin');
    await tamperedImport(api, admin, admin, 'csv');
  });

test('E2E-2201-15 edited derived cells cannot change a price or a Discount (Moderator, XLSX with numeric cells)',
  tags('T5', '@security'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    await tamperedImport(api, admin, moderator, 'xlsx');
  });

test('E2E-2201-16 a new row cannot get a price from a derived cell', tags('T5', '@security'), async ({ actors, api }) => {
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const f4 = await createF4(admin);
  const control = await exportedFile(admin, 'csv', { q: f4.mark });
  await previewReport(await previewImport(api, admin, 'derived-control.csv', control.bytes), { derivedCellsIgnored: 0 });
  const discounts = await discountSnapshot(admin, f4Ids(f4));
  const derived: ImportRow = {
    'derived.effectivePrice': '10.00', 'derived.discountTargetType': 'PRODUCT', 'derived.discountKind': 'FLAT',
    'derived.discountValue': '5.00', 'derived.discountSaving': '5.00',
  };

  for (const actor of [admin, moderator]) {
    const name = `Derived new ${actor.kind} ${token()}`;
    const row = newEquipmentRow(f4.p.name, { name, active: 'false', sellingPrice: '', mrp: '', ...derived });
    const bytes = rebuild('csv', HEADERS, [row]);
    const expected = { rows: 1, created: 1, updated: 0, unchanged: 0, derivedCellsIgnored: 1, ...cleanReport };
    await previewReport(await previewImport(api, actor, 'derived-new.csv', bytes), { ...expected, applied: false });
    await previewReport(await applyImport(api, actor, randomUUID(), 'derived-new.csv', bytes), { ...expected, applied: true });
    const created = await onlyProductNamed(admin, name);
    expect(created, actor.kind).toMatchObject({
      status: 'NEEDS_PRICE', sellingPrice: null, mrp: null, effectivePrice: null, appliedDiscount: null,
    });
    expect(await discountSnapshot(admin, [created.id]), `${actor.kind}: no Discount for the new Product`).toEqual([]);
  }
  expect(await discountSnapshot(admin, f4Ids(f4))).toEqual(discounts);
});

test('E2E-2201-17 formulas, text and hidden derived columns are ignored, not executed and not refused',
  tags('T5', '@security'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a, b, d } = f4.products;
    const fromXlsx = await exportedFile(admin, 'xlsx', { q: f4.mark });
    await previewReport(await previewImport(api, admin, 'derived-control.xlsx', fromXlsx.bytes), { derivedCellsIgnored: 0 });
    const aRow = sheetRow(fromXlsx.rows, a);
    const xlsxRecords = asRecords(fromXlsx.header, fromXlsx.rows);
    const ignored = { rows: 7, created: 0, updated: 0, unchanged: 7, ...cleanReport };

    const formulaFile = rebuild('xlsx', fromXlsx.header, xlsxRecords, {
      formula: { row: aRow, column: 'derived.effectivePrice', expression: '=45*2', cached: '90' },
      hiddenColumns: ['derived.discountSaving'],
    });
    await previewReport(await previewImport(api, admin, 'derived-formula.xlsx', formulaFile),
      { ...ignored, applied: false, derivedCellsIgnored: 1 });

    const fromCsv = await exportedFile(admin, 'csv', { q: f4.mark });
    const textFile = rebuild('csv', fromCsv.header, tamper(asRecords(fromCsv.header, fromCsv.rows), {
      [a.id]: { 'derived.discountValue': '=1+1' },
      [b.id]: { 'derived.effectivePrice': 'abc' },
      // A cleared cell where today's price is expected differs too.
      [d.id]: { 'derived.effectivePrice': '' },
    }));
    await previewReport(await previewImport(api, admin, 'derived-text.csv', textFile),
      { ...ignored, applied: false, derivedCellsIgnored: 3 });

    // Contrast: the same formula in a stored column is still refused, as in E2E-21-08.
    const storedFormula = rebuild('xlsx', fromXlsx.header, xlsxRecords,
      { formula: { row: aRow, column: 'sellingPrice', expression: '=0.5*2', cached: '1' } });
    await previewReport(await previewImport(api, admin, 'stored-formula.xlsx', storedFormula), {
      applied: false, rows: 7, problemRows: 1, derivedCellsIgnored: 0,
      problems: [{ row: aRow, column: 'sellingPrice', code: 'FORMULA', product: a.name }],
    });
  });

test('E2E-2201-18 only the five exact derived headers are ignored', tags('T5', '@security'), async ({ actors, api }) => {
  const admin = await actors('admin');
  const f4 = await createF4(admin);
  const file = await exportedFile(admin, 'csv', { q: f4.mark });
  const records = asRecords(file.header, file.rows);
  const unchanged = { applied: false, rows: 7, created: 0, updated: 0, unchanged: 7, derivedCellsIgnored: 0, ...cleanReport };
  await previewReport(await previewImport(api, admin, 'derived-all.csv', file.bytes), unchanged);

  const subset = [...STORED_HEADERS, 'derived.effectivePrice', 'derived.discountKind'];
  await previewReport(await previewImport(api, admin, 'derived-subset.csv', rebuild('csv', subset, records)), unchanged);

  // Derived headers first and in mixed case; the records are keyed by those exact strings, so each cell keeps its value.
  const mixed = ['DERIVED.EffectivePrice', 'Derived.DiscountTargetType', 'derived.DISCOUNTKIND', 'DeRiVeD.discountValue',
    'derived.discountsaving'];
  const mixedRecords = records.map((record) => ({
    ...record, ...Object.fromEntries(mixed.map((name, index) => [name, record[DERIVED_HEADERS[index]]])),
  }));
  await previewReport(await previewImport(api, admin, 'derived-mixed.csv',
    rebuild('csv', [...mixed, ...STORED_HEADERS], mixedRecords)), unchanged);

  const withValue = (column: string, value: string) => records.map((record) => ({ ...record, [column]: value }));
  const refused: { name: string; header: string[]; rows: ImportRow[] }[] = [
    { name: 'derived.effectivePrice twice', header: [...HEADERS, 'derived.effectivePrice'], rows: records },
    { name: 'derived.foo', header: [...HEADERS, 'derived.foo'], rows: withValue('derived.foo', '1.00') },
    { name: 'effectivePrice without prefix', header: [...HEADERS, 'effectivePrice'], rows: withValue('effectivePrice', '1.00') },
    { name: 'appliedDiscount', header: [...HEADERS, 'appliedDiscount'], rows: withValue('appliedDiscount', 'x') },
    { name: 'a value under a blank header', header: [...HEADERS, ''], rows: withValue('', 'x') },
  ];
  for (const { name, header, rows } of refused) {
    await test.step(name, async () => {
      await expectImportError(await previewImport(api, admin, 'derived-refused.csv', rebuild('csv', header, rows)), 400,
        'IMPORT_COLUMNS_INVALID');
    });
  }
});

test('E2E-2201-19 the import template and the problem columns still use the 15 stored names only',
  tags('T5', '@regression', '@cross-21-2201'), async ({ actors, api }) => {
    const admin = await actors('admin');
    const f4 = await createF4(admin);
    const { a } = f4.products;
    const file = await exportedFile(admin, 'csv', { q: f4.mark });
    expect20(file);

    const template = await api.get(`${frontendUrl}/catalog-import-template.csv`);
    expect(template.status()).toBe(200);
    const templateHeader = (await template.text()).replace(/^﻿/, '').split(/\r?\n/)[0].split(',');
    expect(templateHeader).toEqual(STORED_HEADERS);

    const records = asRecords(file.header, file.rows);
    const recordA = records.filter((record) => record.id === a.id);
    await previewReport(await previewImport(api, admin, 'template.csv', rebuild('csv', templateHeader, recordA)), {
      applied: false, rows: 1, created: 0, updated: 0, unchanged: 1, derivedCellsIgnored: 0, ...cleanReport,
    });

    const aRow = sheetRow(file.rows, a);
    const refusedRow = await previewReport(await previewImport(api, admin, 'derived-problem.csv',
      rebuild('csv', file.header, tamper(records, { [a.id]: { name: '' } }))), { applied: false, rows: 7, derivedCellsIgnored: 0 });
    expect(refusedRow.problemRows).toBe(1);
    expect(refusedRow.problems.map((problem) => [problem.row, problem.column, problem.code])).toEqual([[aRow, 'name', 'REQUIRED']]);
  });
