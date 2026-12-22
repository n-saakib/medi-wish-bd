import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordDiagnostic } from './browser/diagnostics';

let directory = '';
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'mw-diagnostics-')); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(directory, { recursive: true, force: true }); });

it('adds one line per call with route files, rule names, message keys and numbers', () => {
  const artifact = join(directory, 'output.log');
  vi.stubEnv('MEDI_WISH_BROWSER_DIAGNOSTICS', artifact);
  recordDiagnostic('Bangla sweep problem', { route: '(store)/categories/[categoryId]/page.tsx', rule: 'english', message: 'cart.addToCart', count: 2 });
  recordDiagnostic('Storefront not ready', { port: 3118, exit: 'none', ECONNREFUSED: 4 });
  expect(readFileSync(artifact, 'utf8')).toBe(
    'Bangla sweep problem route=(store)/categories/[categoryId]/page.tsx rule=english message=cart.addToCart count=2\n'
    + 'Storefront not ready port=3118 exit=none ECONNREFUSED=4\n');
});

it('replaces a name or value that could be text from a page, whole, never in part', () => {
  const artifact = join(directory, 'output.log');
  vi.stubEnv('MEDI_WISH_BROWSER_DIAGNOSTICS', artifact);
  recordDiagnostic('Case', {
    sentence: 'House 12 Road 7', markup: '"><script>', email: 'user@example.test', bangla: 'নাপা', lines: 'a\nb', empty: '', long: 'x'.repeat(121), 'a name': 1,
  });
  expect(readFileSync(artifact, 'utf8'))
    .toBe('Case sentence=other markup=other email=other bangla=other lines=other empty=other long=other other=1\n');
});

it('writes nothing in a local run, which has no diagnostics file', () => {
  vi.stubEnv('MEDI_WISH_BROWSER_DIAGNOSTICS', undefined as unknown as string);
  recordDiagnostic('Case', { rule: 'lang' });
  expect(readdirSync(directory)).toEqual([]);
});
