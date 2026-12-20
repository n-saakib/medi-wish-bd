import { readFileSync } from 'node:fs';
import path from 'node:path';
import { IntlMessageFormat } from 'intl-messageformat';
import { createTranslator } from 'use-intl/core';

/*
 * Ticket 65 catalog checks (U-F3, U-F4), shared by `messagesParity.test.ts`. Pure functions over two catalogs and the
 * committed fixture `tests/fixtures/messageNumericArguments.json`; nothing reads an ignored planning file. A problem
 * names the key and the rule only, never a message value.
 */

export type Catalog = { [key: string]: string | Catalog };
export type NumericRow = { key: string; argument: string; valueType: 'number' | 'integerString' };
export type CatalogFixture = {
  numericArguments: NumericRow[];
  formatExampleKeys: string[];
  identicalInBothCatalogsKeys: string[];
  keysAddedByT2?: string[];
};
export type Problem = { key: string; rule: string };

export const catalogDirectory = path.join(import.meta.dirname, '../messages');

/** A catalog from `messages/`, or `null` when the file does not exist yet (the Bangla catalog before T2). */
export function readCatalogFile(locale: 'en' | 'bn'): Catalog | null {
  try {
    return JSON.parse(readFileSync(path.join(catalogDirectory, `${locale}.json`), 'utf8')) as Catalog;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function readFixture(): CatalogFixture {
  return JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures/messageNumericArguments.json'), 'utf8')) as CatalogFixture;
}

export function flattenCatalog(catalog: Catalog): Map<string, string> {
  const leaves = new Map<string, string>();
  const walk = (node: Catalog, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      const full = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string') leaves.set(full, value);
      else walk(value, full);
    }
  };
  walk(catalog, '');
  return leaves;
}

/** `intl-messageformat` AST element types (the parser's `TYPE` enum). */
const LITERAL = 0;
const ARGUMENT = 1;
const NUMBER = 2;
const SELECT = 5;
const PLURAL = 6;
const TAG = 8;
type Ast = { type: number; value?: string; options?: Record<string, { value: Ast[] }>; children?: Ast[] };

function parseMessage(message: string): Ast[] | null {
  try {
    return new IntlMessageFormat(message, 'en').getAst() as unknown as Ast[];
  } catch {
    return null;
  }
}

function walk(nodes: Ast[], visit: (node: Ast, path: string[]) => void, path: string[] = []): void {
  for (const node of nodes) {
    visit(node, path);
    if (node.options) for (const option of Object.values(node.options)) walk(option.value, visit, path);
    if (node.children) walk(node.children, visit, [...path, node.value ?? '']);
  }
}

type Shape = {
  /** Every argument name, including plural and select selectors and tag-less names. */
  names: Set<string>;
  /** Each plain `{x}` and `{x, number}` occurrence, by type. */
  plain: string[];
  numbered: string[];
  plurals: { argument: string; options: string[] }[];
  selects: { argument: string; options: string[] }[];
  tags: string[];
  literalText: string[];
};

function shapeOf(ast: Ast[]): Shape {
  const shape: Shape = { names: new Set(), plain: [], numbered: [], plurals: [], selects: [], tags: [], literalText: [] };
  walk(ast, (node, path) => {
    if (node.type === LITERAL) shape.literalText.push(node.value ?? '');
    else if (node.type === ARGUMENT) { shape.plain.push(node.value ?? ''); shape.names.add(node.value ?? ''); }
    else if (node.type === NUMBER) { shape.numbered.push(node.value ?? ''); shape.names.add(node.value ?? ''); }
    else if (node.type === PLURAL) {
      shape.names.add(node.value ?? '');
      shape.plurals.push({ argument: node.value ?? '', options: Object.keys(node.options ?? {}) });
    } else if (node.type === SELECT) {
      shape.names.add(node.value ?? '');
      shape.selects.push({ argument: node.value ?? '', options: Object.keys(node.options ?? {}) });
    } else if (node.type === TAG) shape.tags.push([...path, node.value ?? ''].join('>'));
  });
  return shape;
}

const sameSet = (a: Iterable<string>, b: Iterable<string>) => {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
};

/**
 * Compares a Bangla catalog with the English one under the fixture. Rules reported (each by key): `missing-key`,
 * `extra-key`, `empty-value`, `parse-error`, `arguments-differ`, `numeric-argument-plain` (a listed pair written `{x}`),
 * `number-on-unlisted-argument` (`{x, number}` on a pair the fixture does not list), `plural-options`, `select-options`,
 * `tags-differ`, `ascii-digit` and `no-bengali-script`.
 */
export function compareCatalogs(en: Catalog, bn: Catalog, fixture: CatalogFixture): Problem[] {
  const problems: Problem[] = [];
  const english = flattenCatalog(en);
  const bangla = flattenCatalog(bn);
  const listed = new Set(fixture.numericArguments.map((row) => `${row.key}\u0000${row.argument}`));
  const formatExamples = new Set(fixture.formatExampleKeys);
  const identical = new Set(fixture.identicalInBothCatalogsKeys);
  for (const key of english.keys()) if (!bangla.has(key)) problems.push({ key, rule: 'missing-key' });
  for (const key of bangla.keys()) if (!english.has(key)) problems.push({ key, rule: 'extra-key' });
  for (const [key, value] of bangla) {
    const source = english.get(key);
    if (source === undefined) continue;
    if (value.trim() === '') { problems.push({ key, rule: 'empty-value' }); continue; }
    const enAst = parseMessage(source);
    const bnAst = parseMessage(value);
    if (!bnAst || !enAst) { problems.push({ key, rule: 'parse-error' }); continue; }
    const enShape = shapeOf(enAst);
    const bnShape = shapeOf(bnAst);
    if (!sameSet(enShape.names, bnShape.names)) problems.push({ key, rule: 'arguments-differ' });
    for (const argument of new Set(bnShape.plain)) {
      if (listed.has(`${key}\u0000${argument}`)) problems.push({ key, rule: 'numeric-argument-plain' });
    }
    for (const argument of new Set(bnShape.numbered)) {
      if (!listed.has(`${key}\u0000${argument}`)) problems.push({ key, rule: 'number-on-unlisted-argument' });
    }
    const pluralsOk = enShape.plurals.length === bnShape.plurals.length && bnShape.plurals.every((plural, index) => {
      const source = enShape.plurals[index];
      const exact = source.options.filter((option) => option.startsWith('='));
      return plural.argument === source.argument && plural.options.includes('other')
        && plural.options.every((option) => option === 'one' || option === 'other' || exact.includes(option))
        && exact.every((option) => plural.options.includes(option));
    });
    if (!pluralsOk) problems.push({ key, rule: 'plural-options' });
    const selectsOk = enShape.selects.length === bnShape.selects.length && bnShape.selects.every((select, index) =>
      select.argument === enShape.selects[index].argument && sameSet(select.options, enShape.selects[index].options));
    if (!selectsOk) problems.push({ key, rule: 'select-options' });
    if (enShape.tags.join('|') !== bnShape.tags.join('|')) problems.push({ key, rule: 'tags-differ' });
    if (!formatExamples.has(key) && /[0-9]/.test(bnShape.literalText.join(''))) problems.push({ key, rule: 'ascii-digit' });
    if (!identical.has(key) && !/[\u0980-\u09FF]/.test(bnShape.literalText.join(''))) problems.push({ key, rule: 'no-bengali-script' });
  }
  return problems;
}

/** The fixture itself must not rot: every numeric row names a real key and an argument its English message uses. */
export function checkFixture(en: Catalog, fixture: CatalogFixture): Problem[] {
  const problems: Problem[] = [];
  const english = flattenCatalog(en);
  const seen = new Set<string>();
  for (const row of fixture.numericArguments) {
    const identity = `${row.key}\u0000${row.argument}`;
    if (seen.has(identity)) problems.push({ key: row.key, rule: 'fixture-duplicate-row' });
    seen.add(identity);
    const source = english.get(row.key);
    const ast = source === undefined ? null : parseMessage(source);
    if (!ast) problems.push({ key: row.key, rule: 'fixture-key-missing-from-en' });
    else if (!shapeOf(ast).names.has(row.argument)) problems.push({ key: row.key, rule: 'fixture-argument-not-in-message' });
  }
  const pending = new Set(fixture.keysAddedByT2 ?? []);
  for (const key of [...fixture.formatExampleKeys, ...fixture.identicalInBothCatalogsKeys]) {
    if (!english.has(key) && !pending.has(key)) problems.push({ key, rule: 'fixture-allowlist-key-missing-from-en' });
  }
  return problems;
}

/**
 * Formats every key of a catalog through `createTranslator` with synthetic arguments of the type the fixture records:
 * a JS number, an integer string, or a formatted string (`৳১,০৪০.০০`) for everything else. Reports `format-error` for any
 * `onError` call and `nan-output` when the output prints `NaN`.
 */
export function formatEveryMessage(locale: 'en' | 'bn', catalog: Catalog, fixture: CatalogFixture): Problem[] {
  const problems: Problem[] = [];
  let errorCount = 0;
  const rows = new Map(fixture.numericArguments.map((row) => [`${row.key}\u0000${row.argument}`, row.valueType]));
  const translator = createTranslator({
    locale, messages: catalog as never,
    onError: () => { errorCount += 1; },
  });
  for (const [key, message] of flattenCatalog(catalog)) {
    const ast = parseMessage(message);
    if (!ast) continue;
    const values: Record<string, unknown> = {};
    walk(ast, (node) => {
      if (node.type === TAG) { values[node.value ?? ''] = (chunks: string) => chunks; return; }
      if (node.type !== ARGUMENT && node.type !== NUMBER && node.type !== PLURAL && node.type !== SELECT) return;
      const name = node.value ?? '';
      const type = rows.get(`${key}\u0000${name}`);
      if (node.type === SELECT) values[name] = Object.keys(node.options ?? {}).find((option) => option !== 'other') ?? 'other';
      else if (node.type === PLURAL || type === 'number') values[name] = 3;
      else if (type === 'integerString') values[name] = '10';
      else values[name] = '৳১,০৪০.০০';
    });
    const before = errorCount;
    let output = '';
    try {
      output = (translator as unknown as { markup: (key: string, values: unknown) => string }).markup(key, values);
    } catch {
      problems.push({ key, rule: 'format-error' });
      continue;
    }
    if (errorCount > before) problems.push({ key, rule: 'format-error' });
    if (output.includes('NaN')) problems.push({ key, rule: 'nan-output' });
  }
  return problems;
}

/** `key: rule` lines, the form the tests compare (no message text). */
export function describeProblems(problems: Problem[]): string[] {
  return problems.map((problem) => `${problem.key}: ${problem.rule}`);
}
