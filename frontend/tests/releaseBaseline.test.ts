import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import baseline from './fixtures/releaseBaseline.json';

/*
 * Ticket 56 U-56-01: `fixtures/releaseBaseline.json` freezes "spec story -> the existing tests that prove it", so a
 * deleted or renamed test, or a quietly changed exclusion, fails here instead of going unnoticed.
 */

type Row = {
  story: number;
  tickets: string[];
  tests?: { file: string; id: string; behavior: string; named?: string }[];
  note?: string;
  excluded?: string;
};

const rows = baseline as Row[];
const repositoryRoot = path.join(import.meta.dirname, '../..');

/**
 * A line that opens a case: `test(`, `test.describe(`, `it(`, `describe(`, a fixture-bound opener such as `emailTest(` or
 * `cartTest(`, or Java `@DisplayName(`, followed by its title string.
 */
const titleLine = /^\s*(?:(?:test|it|describe|\w+Test)(?:\.\w+)*\(|@DisplayName\()\s*(["'`])((?:\\.|(?!\1).)*)\1/;

/** Some case title in `source` names `id` as a whole token: `E2E-25-08` is not found in `E2E-25-08a`, nor in a comment or body line. */
function namesCase(source: string, id: string): boolean {
  const token = new RegExp(`(^|[^A-Za-z0-9])${id}($|[^A-Za-z0-9])`);
  return source.split(/\r?\n/).some((line) => token.test(titleLine.exec(line)?.[2] ?? ''));
}

/**
 * A case that Tickets 67 to 72 moved into a lower suite carries `named`: a Java test method, or a phrase inside a Vitest
 * case title, in `file`. `id` then stays the old case id, for the story map.
 */
function namesMethodOrTitle(file: string, source: string, named: string): boolean {
  if (file.endsWith('.java')) return new RegExp(`\\bvoid\\s+${named}\\s*\\(`).test(source);
  return source.split(/\r?\n/).some((line) => (titleLine.exec(line)?.[2] ?? '').includes(named));
}

/** Accepted at the owner decision of 2026-12-22 (Ticket 56 plans): staff MFA, OTP, online payment and offline recovery. */
const acceptedExcluded = [5, 28, 29, 30, 31, 36, 58, 60, 61, 62, 63];
/** Accepted partial stories; each carries a note naming what is not covered and who owns it. */
const acceptedPartial = [6, 8, 27, 32, 49, 50, 54, 55, 59];

const storiesWhere = (keep: (row: Row) => boolean) => rows.filter(keep).map((row) => row.story).sort((a, b) => a - b);

describe('U-56-01 the release baseline names the tests behind every spec story', () => {
  it('holds stories 1 to 72 exactly once each', () => {
    expect(rows.map((row) => row.story)).toEqual(Array.from({ length: 72 }, (_, index) => index + 1));
  });

  it('gives every row owning tickets and either 1 to 3 tests with a behavior or a non-empty exclusion, never both', () => {
    for (const row of rows) {
      expect(row.tickets.length, `story ${row.story} names its tickets`).toBeGreaterThan(0);
      if (row.excluded !== undefined) {
        expect(row.excluded.trim().length, `story ${row.story} explains its exclusion`).toBeGreaterThan(0);
        expect(row.tests, `excluded story ${row.story} lists no tests`).toBeUndefined();
        expect(row.note, `excluded story ${row.story} has no note`).toBeUndefined();
        continue;
      }
      expect(row.tests, `story ${row.story} lists tests`).toBeDefined();
      expect(row.tests!.length, `story ${row.story} lists 1 to 3 tests`).toBeGreaterThanOrEqual(1);
      expect(row.tests!.length, `story ${row.story} lists 1 to 3 tests`).toBeLessThanOrEqual(3);
      expect(new Set(row.tests!.map((test) => `${test.file}|${test.named ?? test.id}`)).size, `story ${row.story} repeats no test`).toBe(row.tests!.length);
      for (const test of row.tests!) {
        expect(test.id, `story ${row.story} id shape`).toMatch(/^(E2E|IT)-\d{2}-\d{2}[a-z]?$/);
        expect(test.behavior.trim().length, `${test.id} states its behavior`).toBeGreaterThan(0);
      }
    }
  });

  it('allows a note only on a tests row, shaped "<what is not covered> - <owner ticket or gate>"', () => {
    for (const row of rows.filter((candidate) => candidate.note !== undefined)) {
      expect(row.tests, `story ${row.story} has a note, so it lists tests`).toBeDefined();
      expect(row.note, `story ${row.story} note shape`).toMatch(/^\S.* - \S.*$/);
    }
  });

  it('points every test at an existing, non-demo file that has a case title naming its id', () => {
    for (const row of rows) {
      for (const test of row.tests ?? []) {
        const file = path.join(repositoryRoot, test.file);
        expect(existsSync(file), `${test.id} file exists (${test.file})`).toBe(true);
        expect(path.basename(test.file), `${test.id} is not a demo`).not.toMatch(/demo/i);
        const source = readFileSync(file, 'utf8');
        if (test.named === undefined) expect(namesCase(source, test.id), `${test.id} appears in ${test.file}`).toBe(true);
        else expect(namesMethodOrTitle(test.file, source, test.named), `${test.id}: ${test.named} appears in ${test.file}`).toBe(true);
      }
    }
  });

  it('finds an id only as a whole token inside a case title, not in a comment or body line', () => {
    expect(namesCase("test('E2E-25-08 the case', async () => {", 'E2E-25-08')).toBe(true);
    expect(namesCase("  test.describe('E2E-25-08', () => {", 'E2E-25-08')).toBe(true);
    expect(namesCase('@DisplayName("IT-54-01 the case")', 'IT-54-01')).toBe(true);
    expect(namesCase("emailTest('E2E-32-01 the case', {", 'E2E-32-01')).toBe(true);
    expect(namesMethodOrTitle('A.java', '  void aMethod() {', 'aMethod')).toBe(true);
    expect(namesMethodOrTitle('A.java', '  // aMethod', 'aMethod')).toBe(false);
    expect(namesMethodOrTitle('a.test.tsx', "it('keeps the figures when it fails', () => {", 'keeps the figures')).toBe(true);
    expect(namesMethodOrTitle('a.test.tsx', "  // keeps the figures", 'keeps the figures')).toBe(false);
    expect(namesCase("test('E2E-25-08a the case', ...)", 'E2E-25-08')).toBe(false);
    expect(namesCase("test('E2E-25-080 x')", 'E2E-25-08')).toBe(false);
    expect(namesCase("test('XE2E-25-08 x')", 'E2E-25-08')).toBe(false);
    expect(namesCase("test('E2E-25-08a x') // E2E-25-08: y", 'E2E-25-08')).toBe(false);
    expect(namesCase("// E2E-25-08: a comment\nawait page.goto('/E2E-25-08');", 'E2E-25-08')).toBe(false);
    expect(namesCase("test('E2E-25-08a x')", 'E2E-25-08a')).toBe(true);
  });

  it('keeps the excluded set at the accepted 11 stories', () => {
    expect(storiesWhere((row) => row.excluded !== undefined)).toEqual(acceptedExcluded);
  });

  it('keeps the partial set at the accepted 9 stories', () => {
    expect(storiesWhere((row) => row.note !== undefined)).toEqual(acceptedPartial);
  });
});
