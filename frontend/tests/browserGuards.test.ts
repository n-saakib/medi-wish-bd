import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { banglaRoutes, type BanglaRoute } from './browser/banglaRoutes';
import { recordDiagnostic } from './browser/diagnostics';
import { banglaCopy, catalogCopy, expectDigitSet, flattenCatalog } from './browser/localeSupport';

// Unit tests of the small guards of the browser specs: a digit check that let mixed digits through, a route file without
// a sweep row or a diagnostics line that carried page text would let a real defect or a leak pass. Each helper has its
// own top-level describe, so it can be deleted together with the helper.

describe('localeSupport', () => {
  describe('U-F7 Bangla test helpers (Ticket 65)', () => {
    it('expectDigitSet accepts a pure set and fails on mixed or wrong text', () => {
      expect(() => expectDigitSet('৳১,০৪,০০০.০০', 'beng')).not.toThrow();
      expect(() => expectDigitSet('MW-7K3Q-92XD', 'latn')).not.toThrow();
      expect(() => expectDigitSet('১২ and 34', 'beng')).toThrow(/mixed/i);
      expect(() => expectDigitSet('১২ and 34', 'latn')).toThrow(/mixed/i);
      expect(() => expectDigitSet('১২', 'latn')).toThrow();
      expect(() => expectDigitSet('12', 'beng')).toThrow();
      expect(() => expectDigitSet('no digits', 'latn')).toThrow();
      expect(catalogCopy('en', 'header', 'brand')).toBe('Medi Wish');
      expect(flattenCatalog('en').get('header.brand')).toBe('Medi Wish');
      expect(banglaCopy('header', 'brand')).toBeTruthy();
      // An undefined name would match any heading or button, so a renamed message key must not read as one.
      expect(() => catalogCopy('en', 'header', 'noSuchKey')).toThrow(/No en message/);
    });
  });
});

describe('sweepRoutes', () => {
  /*
   * Ticket 65 U-F9: every route file under `src/app` has a row in the sweep table that `banglaSweep.spec.ts` visits, and
   * every row names a route file that exists, so a page added later cannot be missed by the English-leak sweep.
   */
  const appDirectory = path.join(import.meta.dirname, '../src/app');
  const sweptFiles = new Set(['page.tsx', 'error.tsx', 'not-found.tsx']);

  function routeFiles(directory = appDirectory, prefix = ''): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      if (entry.isDirectory()) return routeFiles(path.join(directory, entry.name), `${prefix}${entry.name}/`);
      return sweptFiles.has(entry.name) ? [`${prefix}${entry.name}`] : [];
    });
  }

  describe('U-F9 the sweep route table covers every route file', () => {
    it('has exactly one row per route file and no row without a file', () => {
      const files = routeFiles().sort();
      expect(banglaRoutes.map((row) => row.file).sort()).toEqual(files);
      expect(new Set(banglaRoutes.map((row) => row.file)).size).toBe(banglaRoutes.length);
    });

    it('keeps the rows well formed: dynamic tokens match the file, error and not-found rows are forced', () => {
      for (const row of banglaRoutes as readonly BanglaRoute[]) {
        const segments = [...row.file.matchAll(/\[(\w+)\]/g)].map((match) => `:${match[1]}`);
        for (const token of segments) expect(row.path, row.file).toContain(token);
        expect(row.path.startsWith('/'), row.file).toBe(true);
        const state = row.file.endsWith('error.tsx') || row.file.endsWith('not-found.tsx');
        expect(row.forcedState !== undefined, row.file).toBe(state);
      }
    });
  });
});

describe('diagnostics', () => {
  let directory = '';
  beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mw-diagnostics-')); });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(directory, { recursive: true, force: true }); });

  it('replaces a name or value that could be text from a page, whole, never in part', () => {
    const artifact = path.join(directory, 'output.log');
    vi.stubEnv('MEDI_WISH_BROWSER_DIAGNOSTICS', artifact);
    // One line per call: route files, rule names, message keys and numbers are written as they are.
    recordDiagnostic('Bangla sweep problem', { route: '(store)/categories/[categoryId]/page.tsx', rule: 'english', message: 'cart.addToCart', count: 2 });
    recordDiagnostic('Storefront not ready', { port: 3118, exit: 'none', ECONNREFUSED: 4 });
    recordDiagnostic('Case', {
      sentence: 'House 12 Road 7', markup: '"><script>', email: 'user@example.test', bangla: 'নাপা', lines: 'a\nb', empty: '', long: 'x'.repeat(121), 'a name': 1,
    });
    expect(readFileSync(artifact, 'utf8')).toBe(
      'Bangla sweep problem route=(store)/categories/[categoryId]/page.tsx rule=english message=cart.addToCart count=2\n'
      + 'Storefront not ready port=3118 exit=none ECONNREFUSED=4\n'
      + 'Case sentence=other markup=other email=other bangla=other lines=other empty=other long=other other=1\n');
  });
});
