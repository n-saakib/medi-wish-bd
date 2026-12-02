// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorMessageKey } from '../src/lib/api';
import { createCatalogExportClient, exportPath, revokeDelayMs, saveFile, type ExportFormat } from '../src/lib/catalogExport';

const categoryId = '0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20';
const csvType = 'text/csv;charset=UTF-8';
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A client whose single request is answered with `response`; `paths` records what was asked. */
function clientAnswering(response: Response) {
  const paths: string[] = [];
  const authenticatedFetch = async <T>(path: string, _init: RequestInit, read: (response: Response) => Promise<T>): Promise<T> => {
    paths.push(path);
    return read(response);
  };
  return { paths, client: createCatalogExportClient({ authenticatedFetch }) };
}

function file(type: string, disposition?: string, body = 'id\r\n'): Response {
  const headers: Record<string, string> = { 'Content-Type': type };
  if (disposition !== undefined) headers['Content-Disposition'] = disposition;
  return new Response(body, { status: 200, headers });
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('catalog export path', () => {
  it('F-1 asks for the whole catalog with only the format', () => {
    expect(exportPath('csv', {})).toBe('/api/staff/products/export?format=csv');
  });

  it('F-2 sends the four applied filters, encoded, and never page or size', () => {
    const path = exportPath('xlsx', { q: 'na pa', categoryId, status: 'NEEDS_PRICE', reviewRequired: true, page: 3, size: 50 });
    expect(path).toBe(`/api/staff/products/export?format=xlsx&q=na+pa&categoryId=${categoryId}&status=NEEDS_PRICE&reviewRequired=true`);
    const params = new URL(path, 'http://test').searchParams;
    expect(params.has('page')).toBe(false);
    expect(params.has('size')).toBe(false);
  });

  it('leaves out an unset review filter', () => {
    expect(exportPath('csv', { reviewRequired: false })).toBe('/api/staff/products/export?format=csv');
  });
});

describe('catalog export client', () => {
  it('F-3 resolves with the file and the server file name', async () => {
    const { client, paths } = clientAnswering(file(csvType, 'attachment; filename="medi-wish-catalog-20200115.csv"'));
    const result = await client.download('csv', { q: 'Napa', page: 2 });
    expect(paths).toEqual(['/api/staff/products/export?format=csv&q=Napa']);
    expect(result.fileName).toBe('medi-wish-catalog-20200115.csv');
    expect(await result.blob.text()).toBe('id\r\n');
  });

  it('accepts the Excel content type and name', async () => {
    const { client } = clientAnswering(file(xlsxType, 'attachment; filename="medi-wish-catalog-20200115.xlsx"', 'PK'));
    await expect(client.download('xlsx', {})).resolves.toMatchObject({ fileName: 'medi-wish-catalog-20200115.xlsx' });
  });

  it.each([
    ['csv', undefined],
    ['csv', 'attachment'],
    ['csv', 'attachment; filename="../../evil.exe"'],
    ['csv', 'attachment; filename="medi-wish-catalog-20200115.xlsx"'],
    ['csv', 'attachment; filename="medi-wish-catalog-2020011.csv"'],
    ['xlsx', 'attachment; filename="medi-wish-catalog-20200115.csv"'],
  ] as const)('F-4 falls back to a fixed %s name for Content-Disposition %s', async (format: ExportFormat, disposition) => {
    const { client } = clientAnswering(file(format === 'csv' ? csvType : xlsxType, disposition));
    await expect(client.download(format, {})).resolves.toMatchObject({ fileName: `medi-wish-catalog.${format}` });
  });

  it.each([
    ['csv', 'text/html'],
    ['csv', 'text/csvx'],
    ['csv', xlsxType],
    ['xlsx', csvType],
  ] as const)('F-5 rejects a %s success with Content-Type %s', async (format, type) => {
    const { client } = clientAnswering(file(type, 'attachment; filename="medi-wish-catalog-20200115.csv"'));
    await expect(client.download(format, {})).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('F-5 accepts the media type in any case and with spaced parameters', async () => {
    const { client } = clientAnswering(file('Text/CSV ; charset=UTF-8'));
    await expect(client.download('csv', {})).resolves.toMatchObject({ fileName: 'medi-wish-catalog.csv' });
  });

  it('F-5 rejects a success without Content-Type', async () => {
    const response = new Response(new Uint8Array([105, 100]), { status: 200 });
    expect(response.headers.get('Content-Type')).toBeNull();
    const { client } = clientAnswering(response);
    await expect(client.download('csv', {})).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('turns a body that fails while being read into REQUEST_FAILED', async () => {
    const body = new ReadableStream({ start(controller) { controller.error(new Error('connection reset')); } });
    const { client } = clientAnswering(new Response(body, { status: 200, headers: { 'Content-Type': csvType } }));
    await expect(client.download('csv', {})).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });

  it.each([
    [403, 'ACCESS_DENIED', 'accessDenied'],
    [400, 'INVALID_REQUEST', 'checkDetails'],
    [500, 'INTERNAL_ERROR', 'genericError'],
  ] as const)('F-6 rejects a %s envelope with its bounded code', async (status, code, key) => {
    const { client } = clientAnswering(Response.json({ code, message: 'ignored', requestId: 'r' }, { status }));
    const download = client.download('csv', {});
    await expect(download).rejects.toMatchObject({ code, status });
    await expect(download.catch(errorMessageKey)).resolves.toBe(key);
  });
});

describe('saving the file', () => {
  it('F-7 clicks one temporary download link and revokes its object URL afterwards', () => {
    vi.useFakeTimers();
    const blob = new Blob(['id\r\n'], { type: csvType });
    const create = vi.fn(() => 'blob:export');
    const revoke = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
    const clicked: { href: string; download: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download, attached: this.isConnected });
    });

    saveFile(blob, 'medi-wish-catalog-20200115.csv');

    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:export', download: 'medi-wish-catalog-20200115.csv', attached: true }]);
    expect(document.querySelector('a')).toBeNull();
    // Revoking synchronously after the click can cancel the download in Chromium.
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(revokeDelayMs);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:export');
  });
});
