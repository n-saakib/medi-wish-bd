import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { APIResponse } from '@playwright/test';
import {
  activeProduct, catalogBody, createCategory, createProduct, equipmentDraft, expect, expectApiError, getProduct, test,
  token, updateCategory, updateProduct, type ApiActor, type Category, type Product,
} from './catalogSupport';
import {
  bigCsv, csv, doctypeWorkbook, duplicateEntry, importHeader, legacyXls, macroWorkbook, manyEntries, manyRows,
  notSpreadsheet, xlsx, zipBomb, type ImportColumn, type ImportRow,
} from './catalogImportFixtures';
import {
  applyImport, catalogImportRow, expectImportError, expectReport, exportRow, freshRow, importCounts, importRoutes,
  newEquipmentRow, newMedicineRow, onlyProductNamed, previewImport, productsNamed, rawImport, sessionTables,
  syntheticMedicine, twoNew, type ImportProblemCode, type ImportReport, type RawPart,
} from './catalogImportSupport';
import { expectPublicNotFound, publicApi, publicCatalog } from './storefrontSupport';
import { apiLogPath, checkedTarget, grantRole, psql, removeRole, tableFingerprints } from './testApi';

/**
 * Ticket 21 catalog import through the real routes of plan §4.0.3, as the Import page and any other HTTP client reach
 * them: Bearer tokens of real sessions, multipart bodies, the built API and PostgreSQL 18. Each test builds its own
 * synthetic Category and Products. Test plan §3.2: E2E-21-01 to 12 and 24.
 */

const t4 = { tag: ['@t21', '@t21-T4'] };

/** Every other table's fingerprint and the three import-related row counts; equal before and after = nothing changed. */
function databaseState() {
  return { tables: tableFingerprints(sessionTables), counts: importCounts() };
}

function equipment(categoryId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return equipmentDraft(categoryId, { name: `Synthdevice ${token()}`, manufacturer: 'Synth Devices', ...overrides });
}

/** Test plan §2 standard fixtures: an active Category and two active Medicines priced 100.00 with MRP 120.00. */
async function standard(admin: ApiActor): Promise<{ category: Category; p1: Product; p2: Product }> {
  const category = await createCategory(admin, `Import category ${token()}`);
  const p1 = await activeProduct(admin, syntheticMedicine(category.id, { name: `Import P1 ${token()}` }),
    '100.00', '120.00');
  const p2 = await activeProduct(admin, syntheticMedicine(category.id, { name: `Import P2 ${token()}` }),
    '100.00', '120.00');
  return { category, p1, p2 };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The number of `catalog_imports` rows holding the SHA-256 of `file`. */
function importRowsForFile(file: Buffer): number {
  const schema = checkedTarget('importRowsForFile');
  const hash = createHash('sha256').update(file).digest('hex');
  return Number(psql(`SELECT count(*) FROM ${schema}.catalog_imports WHERE file_sha256 = '${hash}';`));
}

/** The change types of `productId`'s `product_changes` rows written under `requestId`. */
function changesWithRequestId(productId: string, requestId: string): string[] {
  const schema = checkedTarget('changesWithRequestId');
  if (!uuidPattern.test(productId) || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) throw new Error('Unexpected id');
  const lines = psql(`SELECT change_type FROM ${schema}.product_changes WHERE product_id = '${productId}'`
    + ` AND request_id = '${requestId}' ORDER BY change_type;`);
  return lines === '' ? [] : lines.split(/\r?\n/);
}

function filePart(file: Buffer, filename = 'products.csv', contentType = 'text/csv'): RawPart {
  return { name: 'file', filename, contentType, body: file };
}

const noProblems = { problemRows: 0, problems: [] };

// ---- Access and request shape ----

test('E2E-21-01 Only staff may import', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const customer = await actors('customer');
  const category = await createCategory(admin, `Import access ${token()}`);
  const refused = csv(twoNew(category.name).rows);

  const before = databaseState();
  await expectImportError(await previewImport(api, null, 'products.csv', refused), 401, 'AUTHENTICATION_REQUIRED');
  await expectImportError(await applyImport(api, null, randomUUID(), 'products.csv', refused), 401,
    'AUTHENTICATION_REQUIRED');
  await expectImportError(await previewImport(api, customer, 'products.csv', refused), 403, 'ACCESS_DENIED');
  await expectImportError(await applyImport(api, customer, randomUUID(), 'products.csv', refused), 403, 'ACCESS_DENIED');
  expect(databaseState()).toEqual(before);

  for (const actor of [moderator, admin]) {
    // A file per actor: the same creating file applied twice would be IMPORT_ALREADY_APPLIED.
    const rows = twoNew(category.name).rows;
    const file = csv(rows);
    await expectReport(await previewImport(api, actor, 'products.csv', file),
      { applied: false, rows: 2, created: 2, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
    await expectReport(await applyImport(api, actor, randomUUID(), 'products.csv', file),
      { applied: true, rows: 2, created: 2, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
    for (const values of rows) {
      const product = await onlyProductNamed(admin, values.name!);
      expect(product).toMatchObject({ kind: values.kind, categoryId: category.id, active: false, status: 'NEEDS_PRICE' });
      expect(product.history.map(({ changeType, actorUsername }) => ({ changeType, actorUsername })))
        .toEqual([{ changeType: 'CREATED', actorUsername: actor.username }]);
    }
  }
});

test('E2E-21-02 Request shape is strict', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Import shape ${token()}`);
  const file = csv(twoNew(category.name).rows);
  const idPart = (value: string): RawPart => ({ name: 'id', body: value });
  const cases: { name: string; path: string; parts: RawPart[]; query?: Record<string, string> }[] = [
    { name: 'preview without file', path: importRoutes.preview, parts: [] },
    { name: 'apply without file', path: importRoutes.apply, parts: [idPart(randomUUID())] },
    { name: 'preview with two files', path: importRoutes.preview, parts: [filePart(file), filePart(file)] },
    { name: 'apply with two files', path: importRoutes.apply, parts: [idPart(randomUUID()), filePart(file), filePart(file)] },
    { name: 'preview with a note', path: importRoutes.preview, parts: [filePart(file), { name: 'note', body: 'hello' }] },
    { name: 'apply with a note', path: importRoutes.apply,
      parts: [idPart(randomUUID()), filePart(file), { name: 'note', body: 'hello' }] },
    { name: 'apply without id', path: importRoutes.apply, parts: [filePart(file)] },
    { name: 'apply with id abc', path: importRoutes.apply, parts: [idPart('abc'), filePart(file)] },
    { name: 'apply with the id only in the query', path: importRoutes.apply, parts: [filePart(file)],
      query: { id: randomUUID() } },
  ];

  const before = databaseState();
  for (const { name, path, parts, query } of cases) {
    await test.step(name, async () => {
      await expectImportError(await rawImport(api, admin, path, parts, query), 400, 'INVALID_REQUEST');
    });
  }
  await test.step('JSON bodies', async () => {
    await expectImportError(await admin.post(importRoutes.preview, { file: 'products.csv' }), 415, 'INVALID_REQUEST');
    await expectImportError(await admin.post(importRoutes.apply, { id: randomUUID(), file: 'products.csv' }), 415,
      'INVALID_REQUEST');
  });
  expect(databaseState()).toEqual(before);
});

// ---- Reading files ----

/** Headers shuffled and in mixed case (E2E-21-03). */
const shuffledHeader = [
  'SaleUnit', 'NAME', 'mrp', 'Id', 'description', 'KIND', 'category', 'Version', 'brandname', 'ACTIVE', 'genericName',
  'sellingprice', 'DosageForm', 'requireValidation', 'Manufacturer',
];

/**
 * The E2E-21-03 rows: `twoNew` (the Medicine's description holds a comma and a line break), `updateP1(renamed)` and
 * P2 unchanged, each update row from a fresh read.
 */
async function mixedRows(admin: ApiActor) {
  const fixture = await standard(admin);
  const description = 'Synthetic leaflet, first line\nsecond line';
  const [created, device] = twoNew(fixture.category.name).rows;
  const renamed = `Renamed P1 ${token()}`;
  const rows = [
    { ...created, description }, device,
    await freshRow(admin, fixture.p1.id, { name: renamed }),
    await freshRow(admin, fixture.p2.id),
  ];
  return { ...fixture, rows, description, renamed, newNames: [created.name!, device.name!] };
}

const mixedReport = {
  applied: false, rows: 4, created: 2, updated: 1, unchanged: 1, priceCellsIgnored: 0, derivedCellsIgnored: 0,
  problemRows: 0, problems: [],
};

test('E2E-21-03 CSV preview counts rows and changes nothing', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const { p1, rows, newNames } = await mixedRows(admin);
  expect([...shuffledHeader].map((name) => name.toLowerCase()).sort())
    .toEqual([...importHeader].map((name) => name.toLowerCase()).sort());
  const file = csv(rows, { header: shuffledHeader, bom: true });

  const before = databaseState();
  const report = await expectReport(await previewImport(api, admin, 'products.csv', file), mixedReport);
  expect(report).toEqual(mixedReport);
  expect(databaseState()).toEqual(before);
  expect((await getProduct(admin, p1.id)).name).toBe(p1.name);
  for (const name of newNames) expect(await productsNamed(admin, name)).toEqual([]);
});

test('E2E-21-04 XLSX gives the same result as CSV', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const { category, p1, p2, rows, description, renamed, newNames } = await mixedRows(admin);
  const secondSheetName = `Second sheet ${token()}`;
  const secondSheet: ImportRow[] = [
    { kind: 'TOOL', name: secondSheetName, category: `Missing ${token()}`, requireValidation: 'maybe' },
    { id: 'not-a-uuid', version: 'x', kind: 'MEDICINE', name: '=1+1', saleUnit: '' },
  ];
  const sharedWorkbook = xlsx(rows, { sharedStrings: true, secondSheet, numericCells: ['version'] });

  const csvReport = await expectReport(await previewImport(api, admin, 'products.csv', csv(rows)), mixedReport);
  const inlineReport = await expectReport(await previewImport(api, admin, 'products.xlsx', xlsx(rows)), mixedReport);
  const sharedReport = await expectReport(await previewImport(api, admin, 'products.xlsx', sharedWorkbook), mixedReport);
  expect(inlineReport).toEqual(csvReport);
  expect(sharedReport).toEqual(csvReport);

  const p2Before = await getProduct(admin, p2.id);
  const countsBefore = importCounts();
  await expectReport(await applyImport(api, admin, randomUUID(), 'products.xlsx', sharedWorkbook),
    { ...mixedReport, applied: true });
  expect(importCounts()).toMatchObject({ products: countsBefore.products + 2, catalogImports: countsBefore.catalogImports + 1 });

  const [medicineName, deviceName] = newNames;
  const created = await onlyProductNamed(admin, medicineName);
  expect(created).toMatchObject({
    kind: 'MEDICINE', name: medicineName, genericName: 'Synthetic generic', dosageForm: 'Tablet 5 mg',
    categoryId: category.id, saleUnit: 'Strip of 10 tablets', description, requireValidation: false, active: false,
    sellingPrice: null, mrp: null, status: 'NEEDS_PRICE',
  });
  expect(created.history.map(({ changeType, actorUsername }) => ({ changeType, actorUsername })))
    .toEqual([{ changeType: 'CREATED', actorUsername: admin.username }]);
  expect(await onlyProductNamed(admin, deviceName)).toMatchObject({
    kind: 'EQUIPMENT', name: deviceName, genericName: null, dosageForm: null, categoryId: category.id,
    saleUnit: '1 piece', requireValidation: false, active: false, status: 'NEEDS_PRICE',
  });
  expect(await getProduct(admin, p1.id)).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00' });
  expect(await getProduct(admin, p2.id)).toEqual(p2Before);
  // The second sheet is never read.
  expect(await productsNamed(admin, secondSheetName)).toEqual([]);
});

test('E2E-21-05 A file with invalid rows reports each one and imports nothing', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Import invalid ${token()}`);
  const longName = `Long synthetic name ${token()} `.padEnd(161, 'x');
  expect(longName).toHaveLength(161);
  const rows: ImportRow[] = [
    newEquipmentRow(category.name),
    newEquipmentRow(category.name, { saleUnit: '' }),
    newMedicineRow(category.name, { genericName: '' }),
    newEquipmentRow(category.name, { dosageForm: 'Tablet 5 mg' }),
    newEquipmentRow(category.name, { category: `Unknown category ${token()}` }),
    newEquipmentRow(category.name, { name: longName, requireValidation: 'yes' }),
  ];

  const before = databaseState();
  const report = await expectReport(await applyImport(api, admin, randomUUID(), 'products.csv', csv(rows)), {
    applied: false, rows: 6, created: 1, updated: 0, unchanged: 0, priceCellsIgnored: 0, problemRows: 5,
    problems: [
      { row: 3, column: 'saleUnit', code: 'REQUIRED', product: rows[1].name! },
      { row: 4, column: 'genericName', code: 'REQUIRED', product: rows[2].name! },
      { row: 5, column: 'dosageForm', code: 'INVALID', product: rows[3].name! },
      { row: 6, column: 'category', code: 'UNKNOWN_CATEGORY', product: rows[4].name! },
      { row: 7, column: 'name', code: 'INVALID', product: longName.slice(0, 160) },
      { row: 7, column: 'requireValidation', code: 'INVALID', product: longName.slice(0, 160) },
    ],
  });
  expect(report.problems[4].product).toHaveLength(160);
  expect(databaseState()).toEqual(before);
  // All or nothing (D3): the valid row was not imported.
  expect(await productsNamed(admin, rows[0].name!)).toEqual([]);
});

test('E2E-21-06 Whole-file refusals', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Import refusals ${token()}`);
  const rows = twoNew(category.name).rows;
  const bulk = token();
  const bulkRow = (index: number) => newEquipmentRow(category.name, { name: `Bulk ${bulk} ${index}` });
  const marked = csv([newEquipmentRow(category.name, { name: 'Invalid UTF8 MARK' })]);
  const markAt = marked.indexOf('MARK');
  const invalidUtf8 = Buffer.concat([marked.subarray(0, markAt), Buffer.from([0xc3, 0x28, 0xff]),
    marked.subarray(markAt + 'MARK'.length)]);
  const cases: { name: string; file: string; bytes: Buffer; status: number;
    code: 'IMPORT_COLUMNS_INVALID' | 'IMPORT_FILE_INVALID' | 'IMPORT_TOO_MANY_ROWS' | 'INVALID_REQUEST' }[] = [
    { name: '(a) a header missing', file: 'products.csv', status: 400, code: 'IMPORT_COLUMNS_INVALID',
      bytes: csv(rows, { header: importHeader.filter((column) => column !== 'mrp') }) },
    { name: '(b) name twice', file: 'products.csv', status: 400, code: 'IMPORT_COLUMNS_INVALID',
      bytes: csv(rows, { header: [...importHeader, 'name'] }) },
    { name: '(c) an extra effectivePrice column', file: 'products.csv', status: 400, code: 'IMPORT_COLUMNS_INVALID',
      bytes: csv(rows.map((values) => ({ ...values, effectivePrice: '1.00' })), { header: [...importHeader, 'effectivePrice'] }) },
    { name: '(d) header only', file: 'products.csv', status: 400, code: 'IMPORT_FILE_INVALID', bytes: csv([]) },
    { name: '(e) 1,001 data rows', file: 'products.csv', status: 400, code: 'IMPORT_TOO_MANY_ROWS',
      bytes: csv(manyRows(1001, bulkRow)) },
    { name: '(g) a .txt name', file: 'products.txt', status: 400, code: 'IMPORT_FILE_INVALID', bytes: csv(rows) },
    { name: '(h) XLSX bytes named .csv', file: 'products.csv', status: 400, code: 'IMPORT_FILE_INVALID', bytes: xlsx(rows) },
    { name: '(i) CSV bytes named .xlsx', file: 'products.xlsx', status: 400, code: 'IMPORT_FILE_INVALID', bytes: csv(rows) },
    { name: '(j) invalid UTF-8', file: 'products.csv', status: 400, code: 'IMPORT_FILE_INVALID', bytes: invalidUtf8 },
    { name: '(k) a 3.5 MiB file', file: 'products.csv', status: 400, code: 'INVALID_REQUEST',
      bytes: bigCsv(3.5 * 1024 * 1024) },
  ];

  const before = databaseState();
  for (const { name, file, bytes, status, code } of cases) {
    await test.step(name, async () => {
      await expectImportError(await previewImport(api, admin, file, bytes), status, code);
      await expectImportError(await applyImport(api, admin, randomUUID(), file, bytes), status, code);
    });
  }
  await test.step('(f) exactly 1,000 create rows preview', async () => {
    await expectReport(await previewImport(api, admin, 'products.csv', csv(manyRows(1000, bulkRow))), {
      applied: false, rows: 1000, created: 1000, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems,
    });
  });
  expect(databaseState()).toEqual(before);
});

// ---- Field permissions and formulas ----

test('E2E-21-07 A Moderator\'s price cells are ignored and new Products stay unpurchasable', t4,
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category, p1 } = await standard(admin);
    const renamed = `Moderator renamed ${token()}`;
    const created = newEquipmentRow(category.name, { sellingPrice: '5.00', active: '' });
    const first = csv([await freshRow(moderator, p1.id, { name: renamed, sellingPrice: '1.00', mrp: '2.00' }), created]);

    await expectReport(await applyImport(api, moderator, randomUUID(), 'products.csv', first),
      { applied: true, rows: 2, created: 1, updated: 1, unchanged: 0, priceCellsIgnored: 2, ...noProblems });

    const updated = await getProduct(admin, p1.id);
    expect(updated).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00', active: true, status: 'ACTIVE' });
    expect(updated.history.filter(({ changeType, actorUsername }) =>
      changeType === 'PRICE_CHANGED' && actorUsername === moderator.username)).toEqual([]);
    expect(updated.history[0]).toMatchObject({ changeType: 'CATALOG_UPDATED', actorUsername: moderator.username });

    const product = await onlyProductNamed(admin, created.name!);
    expect(product).toMatchObject({ active: false, status: 'NEEDS_PRICE', sellingPrice: null, mrp: null });
    await expectPublicNotFound(await publicApi(api).product(product.id));
    const listed = await publicCatalog(api).categoryPage(category.id);
    expect(listed.items.map(({ id }) => id)).toContain(p1.id);
    expect(listed.items.map(({ id }) => id)).not.toContain(product.id);

    const activated = newEquipmentRow(category.name, { sellingPrice: '5.00', active: 'true' });
    const before = databaseState();
    await expectReport(await applyImport(api, moderator, randomUUID(), 'products.csv', csv([activated])), {
      applied: false, rows: 1, created: 0, updated: 0, unchanged: 0, problemRows: 1,
      problems: [{ row: 2, column: 'active', code: 'PRICE_REQUIRED', product: activated.name! }],
    });
    expect(databaseState()).toEqual(before);
    expect(await productsNamed(admin, activated.name!)).toEqual([]);
  });

test('E2E-21-08 Hidden columns and formulas cannot set a price', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const { category, p1 } = await standard(admin);
  const renamed = `Formula renamed ${token()}`;
  const hidden = { hiddenColumns: ['sellingPrice', 'mrp'],
    formula: { row: 2, column: 'sellingPrice', expression: '=0.5*2', cached: '1' } };

  const moderatorFile = xlsx([await freshRow(moderator, p1.id, { name: renamed, sellingPrice: '1.00', mrp: '1.00' })],
    hidden);
  await expectReport(await applyImport(api, moderator, randomUUID(), 'products.xlsx', moderatorFile),
    { applied: true, rows: 1, created: 0, updated: 1, unchanged: 0, priceCellsIgnored: 1, ...noProblems });
  expect(await getProduct(admin, p1.id)).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00' });

  // Rebuilt from a fresh export, so the version is current; only the formula price cell differs.
  const adminRow = await freshRow(admin, p1.id, { name: renamed });
  const adminFile = xlsx([adminRow], hidden);
  const before = databaseState();
  await expectReport(await previewImport(api, admin, 'products.xlsx', adminFile), {
    applied: false, rows: 1, created: 0, updated: 0, unchanged: 0, problemRows: 1,
    problems: [{ row: 2, column: 'sellingPrice', code: 'FORMULA', product: renamed }],
  });
  expect(databaseState()).toEqual(before);
  expect(await getProduct(admin, p1.id)).toMatchObject({ sellingPrice: '100.00', mrp: '120.00' });

  const hyperlink = newEquipmentRow(category.name, { description: '=HYPERLINK("http://x","y")' });
  await expectReport(await previewImport(api, admin, 'products.csv', csv([hyperlink])), {
    applied: false, rows: 1, created: 0, problemRows: 1,
    problems: [{ row: 2, column: 'description', code: 'FORMULA', product: hyperlink.name! }],
  });
  const atName = `@Synthetic ${token()}`;
  await expectReport(await previewImport(api, admin, 'products.csv', csv([newEquipmentRow(category.name, { name: atName })])), {
    applied: false, rows: 1, created: 0, problemRows: 1,
    problems: [{ row: 2, column: 'name', code: 'FORMULA', product: atName }],
  });
  expect(databaseState()).toEqual(before);
});

// ---- Retries, staleness and audit ----

test('E2E-21-09 A retried import never creates Products twice', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const { category, p1 } = await standard(admin);
  const rows = twoNew(category.name).rows;
  const file = csv(rows);
  const firstId = randomUUID();

  const first = await expectReport(await applyImport(api, admin, firstId, 'products.csv', file),
    { applied: true, rows: 2, created: 2, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
  const afterFirst = importCounts();

  const replay = await expectReport(await applyImport(api, admin, firstId, 'products.csv', file), {});
  expect(replay).toEqual(first);
  expect(importCounts()).toEqual(afterFirst);

  await expectImportError(await applyImport(api, admin, firstId, 'products.csv', csv(twoNew(category.name).rows)), 409,
    'ID_CONFLICT');
  const secondId = randomUUID();
  await expectImportError(await applyImport(api, admin, secondId, 'products.csv', file), 409, 'IMPORT_ALREADY_APPLIED');
  expect(importCounts()).toEqual(afterFirst);

  for (const values of rows) expect(await productsNamed(admin, values.name!)).toHaveLength(1);
  expect(importRowsForFile(file)).toBe(1);
  expect(catalogImportRow(firstId)).toMatchObject({ created_count: 2, updated_count: 0 });
  expect(catalogImportRow(secondId)).toBeNull();

  const updateOnly = csv([await freshRow(admin, p1.id, { name: `Retried rename ${token()}` })]);
  await expectReport(await applyImport(api, admin, randomUUID(), 'products.csv', updateOnly),
    { applied: true, rows: 1, created: 0, updated: 1, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
  const afterUpdate = await getProduct(admin, p1.id);
  await expectReport(await applyImport(api, admin, randomUUID(), 'products.csv', updateOnly),
    { applied: true, rows: 1, created: 0, updated: 0, unchanged: 1, priceCellsIgnored: 0, ...noProblems });
  expect(await getProduct(admin, p1.id)).toEqual(afterUpdate);
});

test('E2E-21-10 Stale rows are rejected; audit evidence is kept', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const { p1 } = await standard(admin);
  const fromFile = `From file ${token()}`;
  const staleFile = csv([await freshRow(admin, p1.id, { name: fromFile })]);
  const moderatorName = `Moderator edit ${token()}`;
  await updateProduct(moderator, await getProduct(moderator, p1.id), { name: moderatorName });

  const before = databaseState();
  await expectReport(await applyImport(api, admin, randomUUID(), 'products.csv', staleFile), {
    applied: false, rows: 1, updated: 0, problemRows: 1,
    problems: [{ row: 2, column: 'version', code: 'STALE', product: fromFile }],
  });
  expect(databaseState()).toEqual(before);
  expect((await getProduct(admin, p1.id)).name).toBe(moderatorName);

  // The Moderator renames again; the Admin's next file is built from the fresh version.
  await updateProduct(moderator, await getProduct(moderator, p1.id), { name: `Moderator again ${token()}` });
  const current = await getProduct(admin, p1.id);
  const imported = `Imported name ${token()}`;
  const importId = randomUUID();
  const response = await applyImport(api, admin, importId, 'products.csv',
    csv([{ ...exportRow(current), name: imported }]));
  await expectReport(response, { applied: true, rows: 1, created: 0, updated: 1, unchanged: 0, ...noProblems });
  const requestId = response.headers()['x-request-id'];

  const after = await getProduct(admin, p1.id);
  expect(after.name).toBe(imported);
  expect(after.history[0]).toMatchObject({ changeType: 'CATALOG_UPDATED', actorUsername: admin.username });
  expect(after.history.slice(1)).toEqual(current.history.slice(0, 19));
  expect(changesWithRequestId(p1.id, requestId)).toEqual(['CATALOG_UPDATED']);
  expect(catalogImportRow(importId)).toMatchObject({ request_id: requestId, updated_count: 1, created_count: 0 });
});

// ---- Hazards ----

test('E2E-21-11 Hazardous files are refused and nothing is executed', t4, async ({ actors, api }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Import hazards ${token()}`);
  const marker = `Zq${token()}Imp`;
  const markedRows = [newEquipmentRow(category.name, { name: `${marker} cell`, description: `${marker} description` })];
  const header = csv([]).toString('utf8');
  const hazards: { name: string; bytes: Buffer }[] = [
    { name: `${marker}-macro.xlsx`, bytes: macroWorkbook(markedRows) },
    { name: `${marker}-bomb.xlsx`, bytes: zipBomb(markedRows) },
    { name: `${marker}-entries.xlsx`, bytes: manyEntries(300, markedRows) },
    { name: `${marker}-duplicate.xlsx`, bytes: duplicateEntry(markedRows) },
    { name: `${marker}-doctype.xlsx`, bytes: doctypeWorkbook(markedRows) },
    { name: `${marker}-legacy.xlsx`, bytes: legacyXls() },
    { name: `${marker}-image.xlsx`, bytes: notSpreadsheet() },
    { name: `${marker}-unclosed.csv`,
      bytes: Buffer.from(`${header},,EQUIPMENT,"${marker} unclosed,,,,,${category.name},1 piece,,false,,,\r\n`) },
    { name: `${marker}-wide.csv`,
      bytes: csv([newEquipmentRow(category.name, { name: `${marker} wide`, description: marker + 'w'.repeat(70_000) })]) },
  ];

  const before = databaseState();
  for (const { name, bytes } of hazards) {
    await test.step(name.slice(marker.length + 1), async () => {
      for (const send of [() => previewImport(api, admin, name, bytes),
        () => applyImport(api, admin, randomUUID(), name, bytes)]) {
        const started = Date.now();
        const response = await send();
        expect(Date.now() - started, 'answered within 5 s').toBeLessThan(5_000);
        expect((await response.body()).length).toBeLessThan(512);
        await expectImportError(response, 400, 'IMPORT_FILE_INVALID');
      }
    });
  }
  expect(databaseState()).toEqual(before);

  await expectReport(await previewImport(api, admin, `${marker}-normal.csv`, csv(markedRows)),
    { applied: false, rows: 1, created: 1, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
  const readiness = await api.get('/actuator/health/readiness');
  expect(readiness.status()).toBe(200);
  expect((await readiness.json() as { status: string }).status).toBe('UP');
  expect(readFileSync(apiLogPath, 'utf8').includes(marker), 'marker text in the API log').toBe(false);
});

// ---- Regression and role changes (T6) ----

test('E2E-21-12 Import obeys the same rules as single edits (R1)', { tag: ['@t21', '@t21-T6', '@regression'] },
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category, p1 } = await standard(admin);
    const unpriced = await createProduct(admin, syntheticMedicine(category.id, { name: `Unpriced ${token()}` }));
    const device = await createProduct(admin, equipment(category.id, { name: `Device ${token()}` }));
    const closed = await createCategory(admin, `Closed category ${token()}`);
    const inactiveCategory = await updateCategory(admin, closed, { active: false });

    /** Both paths refuse and the Product is deeply equal before and after. */
    async function bothRefuse(productId: string, single: (product: Product) => Promise<APIResponse>,
                              refusal: [number, 'INVALID_REQUEST' | 'PRICE_REQUIRED' | 'ACCESS_DENIED'],
                              importer: ApiActor, changes: ImportRow, expected: (product: Product) => Partial<ImportReport>) {
      const before = await getProduct(admin, productId);
      await expectApiError(await single(before), ...refusal);
      await expectReport(await applyImport(api, importer, randomUUID(), 'products.csv',
        csv([{ ...exportRow(before), ...changes }])), expected(before));
      expect(await getProduct(admin, productId)).toEqual(before);
    }
    const problem = (column: ImportColumn, code: ImportProblemCode) => (product: Product): Partial<ImportReport> => ({
      applied: false, rows: 1, created: 0, updated: 0, unchanged: 0, problemRows: 1,
      problems: [{ row: 2, column, code, product: product.name }],
    });
    const catalogEdit = (actor: ApiActor, changes: Record<string, unknown>) => (product: Product) =>
      actor.put(`/api/staff/products/${product.id}`, catalogBody(product, changes));
    const pricing = (actor: ApiActor, sellingPrice: string, mrp: string | null) => (product: Product) =>
      actor.put(`/api/staff/products/${product.id}/pricing`, { sellingPrice, mrp, version: product.version });

    await test.step('selling price above MRP (Admin)', () => bothRefuse(p1.id, pricing(admin, '130.00', '120.00'),
      [400, 'INVALID_REQUEST'], admin, { sellingPrice: '130.00', mrp: '120.00' }, problem('mrp', 'PRICE_ABOVE_MRP')));
    await test.step('activating an unpriced Product', () => bothRefuse(unpriced.id, catalogEdit(admin, { active: true }),
      [409, 'PRICE_REQUIRED'], admin, { active: 'true' }, problem('active', 'PRICE_REQUIRED')));
    await test.step('empty Sale unit', () => bothRefuse(p1.id, catalogEdit(admin, { saleUnit: '' }),
      [400, 'INVALID_REQUEST'], admin, { saleUnit: '' }, problem('saleUnit', 'REQUIRED')));
    await test.step('medicine without generic name', () => bothRefuse(p1.id, catalogEdit(admin, { genericName: null }),
      [400, 'INVALID_REQUEST'], admin, { genericName: '' }, problem('genericName', 'REQUIRED')));
    await test.step('medicine without dosage form', () => bothRefuse(p1.id, catalogEdit(admin, { dosageForm: null }),
      [400, 'INVALID_REQUEST'], admin, { dosageForm: '' }, problem('dosageForm', 'REQUIRED')));
    await test.step('equipment with a dosage form', () => bothRefuse(device.id,
      catalogEdit(admin, { dosageForm: 'Tablet 5 mg' }), [400, 'INVALID_REQUEST'], admin, { dosageForm: 'Tablet 5 mg' },
      problem('dosageForm', 'INVALID')));
    await test.step('move to an inactive Category', () => bothRefuse(p1.id,
      catalogEdit(admin, { categoryId: inactiveCategory.id }), [400, 'INVALID_REQUEST'], admin,
      { category: inactiveCategory.name }, problem('category', 'UNKNOWN_CATEGORY')));
    await test.step('Moderator price change', () => bothRefuse(p1.id, pricing(moderator, '90.00', '120.00'),
      [403, 'ACCESS_DENIED'], moderator, { sellingPrice: '90.00' }, () => ({
        applied: true, rows: 1, created: 0, updated: 0, unchanged: 1, priceCellsIgnored: 1, ...noProblems,
      })));
  });

test('E2E-21-24 A role change takes effect on the next import', { tag: ['@t21', '@t21-T6', '@cross-08-21'] },
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category, p1 } = await standard(admin);
    const file = csv(twoNew(category.name).rows);

    await expectReport(await previewImport(api, moderator, 'products.csv', file),
      { applied: false, rows: 2, created: 2, updated: 0, unchanged: 0, priceCellsIgnored: 0, ...noProblems });
    removeRole(moderator.username, 'MODERATOR');
    await expectImportError(await previewImport(api, moderator, 'products.csv', file), 403, 'ACCESS_DENIED');

    const renamed = `Former Admin rename ${token()}`;
    const row = await freshRow(admin, p1.id, { name: renamed, sellingPrice: '90.00' });
    removeRole(admin.username, 'ADMIN');
    grantRole(admin.username, 'MODERATOR');
    await expectReport(await applyImport(api, admin, randomUUID(), 'products.csv', csv([row])),
      { applied: true, rows: 1, created: 0, updated: 1, unchanged: 0, priceCellsIgnored: 1, ...noProblems });
    expect(await getProduct(admin, p1.id)).toMatchObject({ name: renamed, sellingPrice: '100.00', mrp: '120.00' });
  });
