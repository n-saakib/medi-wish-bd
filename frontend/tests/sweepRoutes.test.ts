import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { banglaRoutes, routeFileFor, type BanglaRoute } from './browser/banglaRoutes';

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
  it('finds the 37 route files of the application', () => {
    expect(routeFiles()).toHaveLength(37);
  });

  it('has exactly one row per route file and no row without a file', () => {
    const files = routeFiles().sort();
    expect(banglaRoutes.map((row) => row.file).sort()).toEqual(files);
    expect(new Set(banglaRoutes.map((row) => row.file)).size).toBe(banglaRoutes.length);
  });

  it('names an existing source file for every row', () => {
    for (const row of banglaRoutes) {
      expect(routeFiles()).toContain(routeFileFor(row).replace('src/app/', ''));
    }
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
