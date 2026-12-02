import { execFileSync } from 'node:child_process';
import type { APIResponse } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyText, expectSearchPage, expectSearchRejected, searchCatalogSql, searchCopy, seedSearchCatalog, suggestionPattern,
  typo, word, type SearchPage,
} from './browser/searchSupport';
import type { PublicCard } from './browser/storefrontSupport';
import { testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(() => '480') };
});

const categoryId = '0000000a-0000-4000-8000-00000000ab19';
const schema = 'mw_browser_0123456789ab';
const card = (index: number): PublicCard => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name: `Synthetic ${index}`, genericName: 'Salt',
  saleUnit: 'Strip of 10', image: null,
  price: { sellingPrice: '120.00', mrp: null, price: '120.00', saving: '0.00', discount: null },
});
const page: SearchPage = { items: [card(1), card(2)], page: 0, size: 24, totalItems: 2 };

function reply(body: unknown, status = 200, headers: Record<string, string | undefined> = {}): APIResponse {
  return {
    status: () => status,
    url: () => 'http://127.0.0.1:18115/api/products/search',
    headers: () => ({ 'cache-control': 'no-store', 'content-type': 'application/json', 'x-request-id': 'fixture-19', ...headers }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as APIResponse;
}

const rejected = { code: 'INVALID_REQUEST', message: 'The request is invalid.', requestId: 'fixture-19' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(execFileSync).mockClear();
});

describe('Ticket 19 search words', () => {
  it('makes 10 allowed letters that differ between calls', () => {
    const words = Array.from({ length: 20 }, word);
    for (const value of words) expect(value).toMatch(/^[abcdefghijklmnoprstuvwy]{10}$/);
    expect(new Set(words).size).toBe(words.length);
  });

  it('changes exactly one letter and never returns its input', () => {
    for (const value of [...Array.from({ length: 20 }, word), 'abcdxfghij']) {
      const changed = typo(value);
      expect(changed).not.toBe(value);
      expect(changed).toHaveLength(value.length);
      expect([...changed].filter((letter, index) => letter !== value[index])).toHaveLength(1);
    }
  });

  it('counts results in English and matches copy with either apostrophe', () => {
    expect(searchCopy.resultCount(1)).toBe('1 result');
    expect(searchCopy.resultCount(2)).toBe('2 results');
    expect(copyText(searchCopy.errorTitle).test("Search couldn't load Try again")).toBe(true);
    expect(searchCopy.heading('abc')).toBe('“abc”');
  });

  it('builds the suggestion row pattern from the name, generic name and Sale Unit', () => {
    expect(suggestionPattern(card(1)).test('Synthetic 1Salt · Strip of 10৳120.00')).toBe(true);
    expect(suggestionPattern(card(1)).test('Synthetic 12Salt · Strip of 10')).toBe(false);
    expect(suggestionPattern({ ...card(1), genericName: null }).test('Synthetic 1 Strip of 10')).toBe(true);
  });
});

describe('Ticket 19 search contract guards', () => {
  it('accepts a valid page and rejects a wrong size, an extra key, a duplicate id and 25 items', async () => {
    await expect(expectSearchPage(reply(page))).resolves.toEqual(page);
    await expect(expectSearchPage(reply({ ...page, page: 1 }), 1)).resolves.toBeTruthy();
    await expect(expectSearchPage(reply({ ...page, size: 20 }))).rejects.toThrow();
    await expect(expectSearchPage(reply({ ...page, q: 'echo' }))).rejects.toThrow();
    await expect(expectSearchPage(reply({ ...page, items: [card(1), card(1)] }))).rejects.toThrow();
    const many = Array.from({ length: 25 }, (_, index) => card(index + 1));
    await expect(expectSearchPage(reply({ ...page, items: many, totalItems: 25 }))).rejects.toThrow();
    await expect(expectSearchPage(reply(page), 1)).rejects.toThrow();
    await expect(expectSearchPage(reply(page, 401))).rejects.toThrow();
  });

  it('accepts the exact rejection and refuses an extra key, an echoed secret and a foreign request id', async () => {
    await expect(expectSearchRejected(reply(rejected, 400), ['secretmark'])).resolves.toBeUndefined();
    await expect(expectSearchRejected(reply({ ...rejected, field: 'q' }, 400))).rejects.toThrow();
    await expect(expectSearchRejected(reply({ ...rejected, message: 'bad secretmark' }, 400), ['secretmark']))
      .rejects.toThrow();
    await expect(expectSearchRejected(reply(rejected, 400, { 'x-echo': 'secretmark' }), ['secretmark'])).rejects.toThrow();
    await expect(expectSearchRejected(reply({ ...rejected, requestId: 'other' }, 400))).rejects.toThrow();
    await expect(expectSearchRejected(reply(rejected, 401))).rejects.toThrow();
  });
});

describe('Ticket 19 filler catalog SQL', () => {
  it('refuses a bad mark and a bad category id before any SQL', () => {
    vi.stubEnv(testSchemaVariable, '');
    for (const mark of ['short', 'ABCDEFGHIJ', "abcdefghi'", 'abcdefghijk']) {
      expect(() => seedSearchCatalog(categoryId, mark)).toThrow('mark of 10 lower-case letters');
    }
    for (const id of [categoryId.toUpperCase(), 'not-a-uuid', `${categoryId}'; DROP TABLE products; --`]) {
      expect(() => seedSearchCatalog(id, 'abcdefghij')).toThrow('lower-case category UUID');
    }
    expect(() => seedSearchCatalog(categoryId, 'abcdefghij')).toThrow('needs the schema set by the test API setup');
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('names the run schema and uses the mark only inside the md5 calls', () => {
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
    const sql = searchCatalogSql(categoryId, 'kmarkworda', 480);
    expect(sql).toContain(`INSERT INTO ${schema}.products (`);
    expect(sql).toContain(`SELECT count(*) FROM ${schema}.products WHERE category_id = '${categoryId}';`);
    expect(sql).toContain('generate_series(1, 480)');
    const outsideMd5 = sql.replace(/md5\('kmarkworda[abc]' \|\| n\)/g, '');
    expect(sql.match(/md5\(/g)).toHaveLength(3);
    expect(outsideMd5).not.toContain('kmarkworda');
    expect(sql).not.toMatch(/\bpublic\./);
    expect(seedSearchCatalog(categoryId, 'kmarkworda')).toBe(480);
    expect(execFileSync).toHaveBeenCalledTimes(1);
  });
});
