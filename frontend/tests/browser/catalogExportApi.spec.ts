import { randomUUID } from 'node:crypto';
import type { APIResponse } from '@playwright/test';
import {
  activeProduct, catalogBody, createCategory, createProduct, expect, expectApiError, getProduct, listProducts, medicineDraft,
  priceProduct, productKeys, productSummaryKeys, test, token, type ApiActor, type ProductSummary,
} from './catalogSupport';
import {
  anonymousExport, createF3, demote, expectedRow, expectExportWorks, exportFile, HEADERS, parseCsv, parseXlsx,
  revokeSessions, rowsOf, sendWithBearer, exportPath, type ExportFormat,
} from './catalogExportSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { registerThroughApi, syntheticCustomer } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 22 catalog export through the real API (browser test plan §4.1, E2E-22-01 … E2E-22-19). Every test starts
 * with a positive control that holds only once `GET /api/staff/products/export` exists; before that the route is
 * answered by `GET /api/staff/products/{id}` with `400`.
 */

const formats: ExportFormat[] = ['csv', 'xlsx'];

/** Every Product id of the staff list for `query`, read page by page at the largest size. */
async function listedIds(actor: ApiActor, query: Record<string, string>): Promise<string[]> {
  const items: ProductSummary[] = [];
  for (let page = 0; page < 50; page += 1) {
    const listed = await listProducts(actor, { ...query, page, size: 50 });
    items.push(...listed.items);
    if ((page + 1) * listed.size >= listed.totalItems) return items.map((item) => item.id);
  }
  throw new Error('More Product pages than expected');
}

/** Products whose text starts with formula characters, plus a description with a quote, a comma and a line break. */
async function injectionFixture(admin: ApiActor) {
  const category = await createCategory(admin, `Export injection ${token()}`);
  const formula = await createProduct(admin, medicineDraft(category.id, {
    name: '=1+1', brandName: '+A', manufacturer: '@B', saleUnit: '-C', genericName: "'D",
    description: 'He said "x", then\r\nleft',
  }));
  const fullWidth = await createProduct(admin, medicineDraft(category.id, { name: `＝SUM(1) ${token()}` }));
  return {
    category,
    formula: await getProduct(admin, formula.id),
    fullWidth: await getProduct(admin, fullWidth.id),
  };
}

test('E2E-22-01 a CSV export holds every supported field of every matching Product', { tag: ['@t22', '@t22-T4'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category, a, b, c } = await createF3(admin);
    const response = await exportFile(admin, 'csv', { categoryId: category.id });
    expect(response.status()).toBe(200);
    const { header, rows } = await rowsOf(response, 'csv');
    expect(header).toEqual(HEADERS);
    expect(rows).toEqual([expectedRow(a, 'csv'), expectedRow(b, 'csv'), expectedRow(c, 'csv')]);
  });

test('E2E-22-02 an XLSX export holds every supported field in string cells of one Products sheet',
  { tag: ['@t22', '@t22-T4'] }, async ({ actors }) => {
    const admin = await actors('admin');
    const { category, a, b, c } = await createF3(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    const response = await exportFile(admin, 'xlsx', { categoryId: category.id });
    expect(response.status()).toBe(200);
    const parsed = parseXlsx(await response.body());
    expect(parsed.sheetName).toBe('Products');
    expect(parsed.rows).toEqual([HEADERS, expectedRow(a, 'xlsx'), expectedRow(b, 'xlsx'), expectedRow(c, 'xlsx')]);
    expect([...parsed.cellTypes].filter((type) => type !== 's' && type !== 'inlineStr')).toEqual([]);
    expect(parsed.formulaCount).toBe(0);
  });

test('E2E-22-03 each list filter selects the same Products in the export as in the Products list',
  { tag: ['@t22', '@t22-T5'] }, async ({ actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Export filters ${token()}`);
    const mark = token();
    await expectExportWorks(admin, { categoryId: category.id });
    const literal = await activeProduct(admin, medicineDraft(category.id, { name: `Filter 100%_ ${mark}` }), '20.00');
    // Matches `100%_` only if `%` and `_` were wildcards.
    await createProduct(admin, medicineDraft(category.id, { name: `Filter 1000ab ${mark}`, requireValidation: true }));
    await priceProduct(admin, await createProduct(admin, medicineDraft(category.id, { name: `Filter inactive ${mark}` })), '30.00');
    await createProduct(admin, medicineDraft(category.id, { name: `Other needs price ${mark}` }));

    const filters: Record<string, string>[] = [
      { q: '100%_' },
      { q: `Filter` },
      { status: 'ACTIVE' },
      { status: 'INACTIVE' },
      { status: 'NEEDS_PRICE' },
      { reviewRequired: 'true' },
      { q: 'filter', status: 'NEEDS_PRICE', reviewRequired: 'true' },
    ];
    for (const filter of filters) {
      const query = { categoryId: category.id, ...filter };
      const response = await exportFile(admin, 'csv', query);
      expect(response.status(), JSON.stringify(filter)).toBe(200);
      const exported = (await rowsOf(response, 'csv')).rows.map((row) => row[0]);
      expect(exported, JSON.stringify(filter)).toEqual(await listedIds(admin, query));
    }
    const onlyLiteral = await rowsOf(await exportFile(admin, 'csv', { categoryId: category.id, q: '100%_' }), 'csv');
    expect(onlyLiteral.rows.map((row) => row[0])).toEqual([literal.id]);
  });

test('E2E-22-04 CSV and XLSX agree cell by cell, with the exact Sale Unit', { tag: ['@t22', '@t22-T5'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category, a } = await createF3(admin);
    const fromCsv = await expectExportWorks(admin, { categoryId: category.id });
    const xlsx = await exportFile(admin, 'xlsx', { categoryId: category.id });
    expect(xlsx.status()).toBe(200);
    const fromXlsx = await rowsOf(xlsx, 'xlsx');
    expect(fromCsv.header).toEqual(HEADERS);
    expect(fromXlsx.header).toEqual(fromCsv.header);
    expect(fromXlsx.rows).toEqual(fromCsv.rows);
    expect(fromCsv.rows).toHaveLength(3);
    expect(fromCsv.byId.get(a.id)![HEADERS.indexOf('saleUnit')]).toBe('Strip of 10 tablets');
    expect(fromCsv.byId.get(a.id)![HEADERS.indexOf('name')]).toBe(a.name);
  });

test('E2E-22-05 CSV escapes delimiters, quotes, line breaks and formula-leading text', { tag: ['@t22', '@t22-T5', '@security'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category, formula, fullWidth } = await injectionFixture(admin);
    const response = await exportFile(admin, 'csv', { categoryId: category.id });
    expect(response.status()).toBe(200);
    const bytes = await response.body();
    const [header, ...rows] = parseCsv(bytes);
    expect(header).toEqual(HEADERS);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((row) => [row[0], row]));
    const row = byId.get(formula.id)!;
    const cell = (name: string) => row[HEADERS.indexOf(name)];
    expect(cell('name')).toBe("'=1+1");
    expect(cell('brandName')).toBe("'+A");
    expect(cell('manufacturer')).toBe("'@B");
    expect(cell('saleUnit')).toBe("'-C");
    expect(cell('genericName')).toBe("''D");
    expect(cell('description')).toBe(formula.description);
    expect(cell('description')).toMatch(/^He said "x", then\r?\nleft$/);
    expect(byId.get(fullWidth.id)![HEADERS.indexOf('name')]).toBe(`'${fullWidth.name}`);
    expect(bytes.toString('utf8')).toContain('"He said ""x"", then');
    expect(row).toEqual(expectedRow(formula, 'csv'));
  });

test('E2E-22-06 XLSX keeps formula-leading text raw in string cells and has no formula', { tag: ['@t22', '@t22-T5', '@security'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category, formula, fullWidth } = await injectionFixture(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    const response = await exportFile(admin, 'xlsx', { categoryId: category.id });
    expect(response.status()).toBe(200);
    const parsed = parseXlsx(await response.body());
    expect(parsed.formulaCount).toBe(0);
    expect([...parsed.cellTypes].filter((type) => type !== 's' && type !== 'inlineStr')).toEqual([]);
    const [header, ...rows] = parsed.rows;
    expect(header).toEqual(HEADERS);
    const byId = new Map(rows.map((row) => [row[0], row]));
    expect(byId.get(formula.id)).toEqual(expectedRow(formula, 'xlsx'));
    expect(byId.get(formula.id)![HEADERS.indexOf('name')]).toBe('=1+1');
    expect(byId.get(fullWidth.id)![HEADERS.indexOf('name')]).toBe(fullWidth.name);
  });

test('E2E-22-07 decimals, text identifiers and Bengali text survive in both formats', { tag: ['@t22', '@t22-T5'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Export values ${token()}`);
    const zeros = await activeProduct(admin, medicineDraft(category.id, { name: '00123' }), '11.50');
    const bengali = await activeProduct(admin, medicineDraft(category.id, { name: `Bengali ${token()}`, brandName: 'নাপা' }),
      '100.00', '120.00');
    await expectExportWorks(admin, { categoryId: category.id });
    for (const format of formats) {
      const response = await exportFile(admin, format, { categoryId: category.id });
      expect(response.status(), format).toBe(200);
      const { header, byId } = await rowsOf(response, format);
      expect(header).toEqual(HEADERS);
      const cell = (id: string, name: string) => byId.get(id)![HEADERS.indexOf(name)];
      expect(cell(zeros.id, 'sellingPrice')).toBe('11.50');
      expect(cell(zeros.id, 'name')).toBe('00123');
      expect(cell(zeros.id, 'id')).toBe(zeros.id);
      expect(cell(zeros.id, 'version')).toBe(String(zeros.version));
      expect(cell(bengali.id, 'sellingPrice')).toBe('100.00');
      expect(cell(bengali.id, 'mrp')).toBe('120.00');
      expect(cell(bengali.id, 'brandName')).toBe('নাপা');
      expect(cell(bengali.id, 'version')).toMatch(/^\d+$/);
      expect(cell(bengali.id, 'version')).toBe(String(bengali.version));
    }
  });

test('E2E-22-08 a filter that matches nothing gives a header-only file, not an error', { tag: ['@t22', '@t22-T5'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category } = await createF3(admin);
    expect((await expectExportWorks(admin, { categoryId: category.id })).rows).toHaveLength(3);
    for (const format of formats) {
      const response = await exportFile(admin, format, { categoryId: category.id, q: `nothing ${token()}` });
      expect(response.status(), format).toBe(200);
      const { header, rows } = await rowsOf(response, format);
      expect(header).toEqual(HEADERS);
      expect(rows).toEqual([]);
    }
  });

test('E2E-22-09 the file has a predictable name, type, encoding and cache headers', { tag: ['@t22', '@t22-T5'] },
  async ({ actors, api }) => {
    assertAwayFromDhakaMidnight();
    const admin = await actors('admin');
    const { category } = await createF3(admin);
    const day = dhakaToday().replaceAll('-', '');
    // Tomcat writes the charset parameter without a space; accept both spellings of the same type.
    const types = { csv: /^text\/csv;\s?charset=UTF-8$/i, xlsx: /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/ };
    for (const format of formats) {
      const response = await exportFile(admin, format, { categoryId: category.id });
      expect(response.status(), format).toBe(200);
      const headers = response.headers();
      const body = await response.body();
      expect(headers['content-type']).toMatch(types[format]);
      expect(headers['content-disposition']).toBe(`attachment; filename="medi-wish-catalog-${day}.${format}"`);
      expect(Number(headers['content-length'])).toBe(body.length);
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['cache-control']).toBe('no-store');
      expect(headers['x-request-id']).toBeTruthy();
      expect([...body.subarray(0, format === 'csv' ? 3 : 2)])
        .toEqual(format === 'csv' ? [0xef, 0xbb, 0xbf] : [0x50, 0x4b]);

      const crossOrigin = await exportFile(admin, format, { categoryId: category.id }, { api, headers: { Origin: frontendUrl } });
      expect(crossOrigin.status()).toBe(200);
      expect(crossOrigin.headers()['access-control-expose-headers'] ?? '').toMatch(/(^|,\s*)Content-Disposition(\s*,|$)/i);
    }
  });

test('E2E-22-10 bad input gets the bounded 400 error, never a file', { tag: ['@t22', '@t22-T5'] }, async ({ actors }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Export bad input ${token()}`);
  await expectExportWorks(admin, { categoryId: category.id });
  const bad: [string | undefined, Record<string, string>][] = [
    [undefined, { categoryId: category.id }],
    ['pdf', { categoryId: category.id }],
    ['CSV', { categoryId: category.id }],
    ['csv', { categoryId: category.id, q: 'x'.repeat(101) }],
    ['csv', { categoryId: 'x' }],
    ['csv', { categoryId: category.id, status: 'SOLD' }],
    ['csv', { categoryId: category.id, reviewRequired: 'yes' }],
  ];
  for (const [format, query] of bad) {
    const response = await exportFile(admin, format, query);
    expect(response.headers()['content-disposition'], exportPath(format, query)).toBeUndefined();
    await expectApiError(response, 400, 'INVALID_REQUEST');
  }
});

test('E2E-22-11 only catalog staff can export', { tag: ['@t22', '@t22-T6', '@security', '@smoke'] }, async ({ actors, api }) => {
  const admin = await actors('admin');
  const { category, a, b, c } = await createF3(admin);
  await expectExportWorks(admin, { categoryId: category.id });
  const names = [a.name, b.name, c.name];
  const customer = await actors('customer');
  const deliveryPerson = await actors('deliveryPerson');
  const query = { categoryId: category.id };
  const refusals: { who: string; send: (format: ExportFormat) => Promise<APIResponse>; status: number;
    code: 'AUTHENTICATION_REQUIRED' | 'ACCESS_DENIED' }[] = [
    { who: 'anonymous', send: (format) => anonymousExport(api, format, query), status: 401, code: 'AUTHENTICATION_REQUIRED' },
    { who: 'customer', send: (format) => exportFile(customer, format, query), status: 403, code: 'ACCESS_DENIED' },
    { who: 'deliveryPerson', send: (format) => exportFile(deliveryPerson, format, query), status: 403, code: 'ACCESS_DENIED' },
  ];
  for (const refusal of refusals) {
    for (const format of formats) {
      const response = await refusal.send(format);
      const text = await response.text();
      expect(response.headers()['content-type'], `${refusal.who} ${format}`).toContain('application/json');
      expect(response.headers()['content-disposition'], `${refusal.who} ${format}`).toBeUndefined();
      for (const name of names) expect(text).not.toContain(name);
      await expectApiError(response, refusal.status, refusal.code);
    }
  }
});

test('E2E-22-12 a Moderator gets the same file as an Admin, prices included', { tag: ['@t22', '@t22-T4'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category, a } = await createF3(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    for (const format of formats) {
      const fromAdmin = await exportFile(admin, format, { categoryId: category.id });
      const fromModerator = await exportFile(moderator, format, { categoryId: category.id });
      expect(fromAdmin.status(), format).toBe(200);
      expect(fromModerator.status(), format).toBe(200);
      const moderatorRows = await rowsOf(fromModerator, format);
      expect(moderatorRows.header).toEqual(HEADERS);
      expect(moderatorRows.rows).toEqual((await rowsOf(fromAdmin, format)).rows);
      expect(moderatorRows.byId.get(a.id)![HEADERS.indexOf('sellingPrice')]).toBe('11.50');
    }
  });

test('E2E-22-13 exporting gives a Moderator no way to change prices', { tag: ['@t22', '@t22-T6', '@security', '@cross-14-22'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const { category, a } = await createF3(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    const exported = await exportFile(moderator, 'csv', { categoryId: category.id });
    expect(exported.status()).toBe(200);
    const row = (await rowsOf(exported, 'csv')).byId.get(a.id)!;
    expect(row[HEADERS.indexOf('sellingPrice')]).toBe('11.50');
    const version = Number(row[HEADERS.indexOf('version')]);
    expect(version).toBe(a.version);

    await expectApiError(await moderator.put(`/api/staff/products/${a.id}/pricing`,
      { sellingPrice: '1.00', mrp: '12.00', version }), 403, 'ACCESS_DENIED');
    await expectApiError(await moderator.put(`/api/staff/products/${a.id}`,
      catalogBody(a, { sellingPrice: '1.00' })), 400, 'INVALID_REQUEST');
    const after = await getProduct(admin, a.id);
    expect(after.sellingPrice).toBe('11.50');
    expect(after.version).toBe(a.version);
  });

test('E2E-22-14 authorization is checked on every request: a role change or revoked session stops the export',
  { tag: ['@t22', '@t22-T6', '@security', '@cross-08-22'] }, async ({ actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Export auth ${token()}`);
    const query = { categoryId: category.id };
    await expectExportWorks(admin, query);
    const bearer = await admin.authorization();
    demote(admin.username);
    await expectApiError(await sendWithBearer(api, bearer, exportPath('csv', query)), 403, 'ACCESS_DENIED');

    const second = await actors('admin');
    await expectExportWorks(second, query);
    const secondBearer = await second.authorization();
    revokeSessions(second.username);
    await expectApiError(await sendWithBearer(api, secondBearer, exportPath('csv', query)), 401, 'AUTHENTICATION_REQUIRED');
  });

test('E2E-22-15 other methods on the export route never return a file', { tag: ['@t22', '@t22-T6', '@security'] },
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Export methods ${token()}`);
    const target = exportPath('csv', { categoryId: category.id });
    await expectExportWorks(admin, { categoryId: category.id });
    const answers = [
      { method: 'POST', response: await admin.send('POST', target), status: 403 },
      { method: 'DELETE', response: await admin.send('DELETE', target), status: 403 },
      { method: 'PUT', response: await admin.put(target, { name: 'x' }), status: 400 },
      { method: 'HEAD', response: await api.fetch(target, { method: 'HEAD', headers: await admin.authorization() }), status: 401 },
    ];
    for (const { method, response, status } of answers) {
      expect(response.status(), method).toBe(status);
      expect(response.ok(), method).toBe(false);
      expect(response.headers()['content-disposition'], method).toBeUndefined();
    }
  });

test('E2E-22-16 the whole-catalog file holds catalog data only', { tag: ['@t22', '@t22-T6', '@regression', '@security'] },
  async ({ actors, api }) => {
    const customer = await registerThroughApi(api, syntheticCustomer(`export.${token()}`));
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const category = await createCategory(admin, `Export privacy ${token()}`);
    const product = await createProduct(admin, medicineDraft(category.id));
    await expectExportWorks(admin, { categoryId: category.id });
    for (const actor of [admin, moderator]) {
      for (const format of formats) {
        // Send exactly the token that is searched for: `actor.get` may renew it between calls.
        const bearer = await actor.authorization();
        const accessToken = bearer.Authorization.replace(/^Bearer /, '');
        const secrets = [customer.username, customer.email, customer.mobile, admin.username, moderator.username, accessToken];
        const response = await sendWithBearer(api, bearer, exportPath(format));
        expect(response.status(), `${actor.kind} ${format}`).toBe(200);
        const bytes = await response.body();
        const { header, rows, byId } = await rowsOf(response, format);
        expect(header).toEqual(HEADERS);
        expect(byId.has(product.id)).toBe(true);
        const cells = rows.flat();
        const raw = format === 'csv' ? bytes.toString('utf8') : '';
        for (const secret of secrets) {
          expect(cells.filter((cell) => cell.includes(secret)), `${actor.kind} ${format}`).toEqual([]);
          expect(raw.includes(secret), `${actor.kind} ${format} raw bytes`).toBe(false);
        }
      }
    }
  });

test('E2E-22-17 a Discount changes the derived columns, not the stored price', { tag: ['@t22', '@t22-T6', '@regression', '@cross-16-22'] },
  async ({ actors }) => {
    assertAwayFromDhakaMidnight();
    const admin = await actors('admin');
    const { category, a } = await createF3(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    await discountApi(admin).create(discountDraft('PRODUCT', a.id, { kind: 'PERCENTAGE', value: '10' }));
    const discounted = await getProduct(admin, a.id);
    expect(discounted.sellingPrice).toBe('11.50');
    expect(Number(discounted.effectivePrice)).toBeLessThan(11.5);
    for (const format of formats) {
      const response = await exportFile(admin, format, { categoryId: category.id });
      expect(response.status(), format).toBe(200);
      const { header, byId } = await rowsOf(response, format);
      expect(header).toEqual(HEADERS);
      expect(byId.get(a.id)![HEADERS.indexOf('sellingPrice')]).toBe('11.50');
      expect(byId.get(a.id)![HEADERS.indexOf('derived.effectivePrice')]).toBe(discounted.effectivePrice);
      expect(byId.get(a.id)).toEqual(expectedRow(discounted, format));
    }
  });

test('E2E-22-18 the export route did not break the list or detail routes', { tag: ['@t22', '@t22-T6', '@regression'] },
  async ({ actors }) => {
    const admin = await actors('admin');
    const { category, a } = await createF3(admin);
    await expectExportWorks(admin, { categoryId: category.id });
    const listed = await listProducts(admin, { categoryId: category.id, page: 0, size: 20 });
    expect(listed.items).toHaveLength(3);
    for (const item of listed.items) expect(Object.keys(item).sort()).toEqual([...productSummaryKeys].sort());
    expect(Object.keys(await getProduct(admin, a.id)).sort()).toEqual(productKeys);
    await expectApiError(await admin.get('/api/staff/products/not-a-uuid'), 400, 'INVALID_REQUEST');
    await expectApiError(await admin.get(`/api/staff/products/${randomUUID()}`), 404, 'NOT_FOUND');
  });

test('E2E-22-19 the export is not limited to one list page', { tag: ['@t22', '@t22-T7'] }, async ({ actors }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Export bulk ${token()}`);
  await expectExportWorks(admin, { categoryId: category.id });
  const mark = token();
  // One after another: the API's connection pool is 4.
  for (let index = 1; index <= 55; index += 1) {
    await createProduct(admin, medicineDraft(category.id, { name: `Bulk ${mark} ${String(index).padStart(2, '0')}` }));
  }
  for (const format of formats) {
    const response = await exportFile(admin, format, { categoryId: category.id });
    expect(response.status(), format).toBe(200);
    const { header, rows } = await rowsOf(response, format);
    expect(header).toEqual(HEADERS);
    expect(rows).toHaveLength(55);
    expect(new Set(rows.map((row) => row[0])).size).toBe(55);
    const names = rows.map((row) => row[HEADERS.indexOf('name')].toLowerCase());
    for (let index = 1; index < names.length; index += 1) {
      expect(names[index - 1] <= names[index], `${names[index - 1]} before ${names[index]}`).toBe(true);
    }
  }
});
