import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  createCatalogImportClient, precheckImportFile, projectImportReport, templateColumns, type ImportReport,
} from '../src/lib/catalogImport';
import type { SessionClient } from '../src/lib/session';

const example: ImportReport = {
  applied: false, rows: 128, created: 14, updated: 109, unchanged: 0, priceCellsIgnored: 3, derivedCellsIgnored: 2,
  problemRows: 5,
  problems: [
    { row: 12, column: 'saleUnit', code: 'REQUIRED', product: 'Losar 50' },
    { row: 40, column: 'name', code: 'REQUIRED', product: null },
  ],
};
const id = '8a6e5b1c-2f3d-4e5f-8a9b-0c1d2e3f4a5b';

function client(answer: () => Response) {
  const calls: { path: string; init: RequestInit }[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (path, init, read) => {
    calls.push({ path, init });
    return read(answer());
  };
  return { calls, client: createCatalogImportClient({ authenticatedFetch }) };
}

describe('catalog import file pre-check', () => {
  it('accepts .csv and .xlsx without case and refuses other extensions', () => {
    expect(precheckImportFile(new File(['x'], 'a.CSV'))).toBeNull();
    expect(precheckImportFile(new File(['x'], 'a.Xlsx'))).toBeNull();
    for (const name of ['a.xlsm', 'a.xls', 'a.pdf', 'csv', 'a.csv.txt']) {
      expect(precheckImportFile(new File(['x'], name)), name).toBe('wrongType');
    }
  });

  it('refuses an empty file and anything over 3,145,728 bytes', () => {
    expect(precheckImportFile(new File([], 'a.csv'))).toBe('empty');
    expect(precheckImportFile(new File([new Uint8Array(3_145_728)], 'a.csv'))).toBeNull();
    expect(precheckImportFile(new File([new Uint8Array(3_145_729)], 'a.csv'))).toBe('tooLarge');
  });

  it('lists the 15 template columns in template order', () => {
    expect(templateColumns).toEqual(['id', 'version', 'kind', 'name', 'brandName', 'genericName', 'dosageForm',
      'manufacturer', 'category', 'saleUnit', 'description', 'requireValidation', 'active', 'sellingPrice', 'mrp']);
  });

  it('serves a template whose only line is the template columns', () => {
    const template = readFileSync(join(process.cwd(), 'public', 'catalog-import-template.csv'), 'utf8');
    expect(template).toBe(`${templateColumns.join(',')}\r\n`);
  });
});

describe('catalog import report projection', () => {
  it('accepts the contract example and drops unexpected fields', () => {
    expect(projectImportReport({ ...example, extra: 'x', problems: example.problems.map((p) => ({ ...p, extra: 1 })) }))
      .toEqual(example);
  });

  it('keeps the derived cell count (U-F1)', () => {
    expect(projectImportReport({ ...example, derivedCellsIgnored: 0 })?.derivedCellsIgnored).toBe(0);
    expect(projectImportReport({ ...example, derivedCellsIgnored: 3 })?.derivedCellsIgnored).toBe(3);
    expect(projectImportReport({ ...example, derivedCellsIgnored: 128 })?.derivedCellsIgnored).toBe(128);
  });

  it('accepts a replayed report', () => {
    const replay = { applied: true, rows: 3, created: 2, updated: 1, unchanged: 0, priceCellsIgnored: 0,
      derivedCellsIgnored: 0, problemRows: 0, problems: [] };
    expect(projectImportReport(replay)).toEqual(replay);
  });

  it.each([
    ['a negative count', { created: -1 }],
    ['a fractional count', { updated: 1.5 }],
    ['a count over 1,000', { rows: 1001 }],
    ['counts that do not add up to the rows', { rows: 129 }],
    ['no data rows', { rows: 0, created: 0, updated: 0, problemRows: 0, problems: [] }],
    ['more ignored price cells than rows', { priceCellsIgnored: 129 }],
    ['no derived cell count', { derivedCellsIgnored: undefined }],
    ['a derived cell count as text', { derivedCellsIgnored: '1' }],
    ['a fractional derived cell count', { derivedCellsIgnored: 1.5 }],
    ['a negative derived cell count', { derivedCellsIgnored: -1 }],
    ['a boolean derived cell count', { derivedCellsIgnored: true }],
    ['more derived cell rows than rows', { derivedCellsIgnored: 129 }],
    ['a non-boolean applied', { applied: 'false' }],
    ['an applied report with problems', { applied: true }],
    ['problem rows without problems', { problems: [] }],
    ['an unknown problem code', { problems: [{ ...example.problems[0], code: 'WRONG' }] }],
    ['an unknown column', { problems: [{ ...example.problems[0], column: 'effectivePrice' }] }],
    ['a row before the first data row', { problems: [{ ...example.problems[0], row: 1 }] }],
    ['a product name over 160 characters', { problems: [{ ...example.problems[0], product: 'x'.repeat(161) }] }],
    ['problems out of row order', { problems: [...example.problems].reverse() }],
    ['more than 100 problems', { problems: Array.from({ length: 101 }, () => example.problems[0]) }],
  ])('refuses %s', (_name, change) => {
    expect(projectImportReport({ ...example, ...change })).toBeUndefined();
  });
});

describe('catalog import client', () => {
  it('previews with only a file part and no Content-Type', async () => {
    const { calls, client: api } = client(() => Response.json(example));
    const file = new File(['id'], 'a.csv');
    await expect(api.preview(file)).resolves.toEqual(example);
    expect(calls[0].path).toBe('/api/staff/catalog-imports/preview');
    expect(calls[0].init.method).toBe('POST');
    expect(new Headers(calls[0].init.headers).has('Content-Type')).toBe(false);
    const body = calls[0].init.body as FormData;
    expect([...body.keys()]).toEqual(['file']);
    expect((body.get('file') as File).name).toBe('a.csv');
  });

  it('applies with the import id and the file', async () => {
    const { calls, client: api } = client(() => Response.json({ ...example, applied: true, rows: 123, problemRows: 0, problems: [] }));
    await api.apply(id, new File(['id'], 'a.xlsx'));
    expect(calls[0].path).toBe('/api/staff/catalog-imports');
    expect(new Headers(calls[0].init.headers).has('Content-Type')).toBe(false);
    const body = calls[0].init.body as FormData;
    expect([...body.keys()]).toEqual(['id', 'file']);
    expect(body.get('id')).toBe(id);
  });

  it('reads a full report of 100 problems with 160-character names (over the 16 KiB default)', async () => {
    const product = 'ক'.repeat(160);
    const problems = Array.from({ length: 100 }, (_, index) => ({ row: index + 2, column: 'description', code: 'INVALID', product }));
    const full = { ...example, rows: 1000, created: 900, updated: 0, problemRows: 100, problems };
    expect(new TextEncoder().encode(JSON.stringify(full)).length).toBeGreaterThan(16 * 1024);
    const { client: api } = client(() => Response.json(full));
    await expect(api.preview(new File(['x'], 'a.csv'))).resolves.toEqual(full);
  });

  it('refuses a body over 256 KiB', async () => {
    const { client: api } = client(() => new Response(`{"pad":"${'x'.repeat(256 * 1024)}"}`, { status: 200 }));
    await expect(api.preview(new File(['x'], 'a.csv'))).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('passes an API error through with its code and status', async () => {
    const { client: api } = client(() => Response.json({ code: 'IMPORT_ALREADY_APPLIED', message: 'ignored' }, { status: 409 }));
    const failure = await api.apply(id, new File(['x'], 'a.csv')).catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: 'IMPORT_ALREADY_APPLIED', status: 409 });
  });

  it.each([201, 204])('refuses success status %s', async (status) => {
    const { client: api } = client(() => new Response(status === 204 ? null : JSON.stringify(example), { status }));
    await expect(api.preview(new File(['x'], 'a.csv'))).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status });
  });

  it('refuses a malformed report', async () => {
    const { client: api } = client(() => Response.json({ ...example, problemRows: 'five' }));
    await expect(api.preview(new File(['x'], 'a.csv'))).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });
});
