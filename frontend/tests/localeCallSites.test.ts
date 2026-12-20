import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Where the locale argument sits (zero-based) in each formatter that takes one. */
const localePosition: Record<string, number> = { formatTaka: 2, formatSignedTaka: 2, formatDateTime: 1, formatDate: 1 };

/** Every call of the four formatters in `source` that does not pass the locale argument, as `name at line`. */
function callsWithoutLocale(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const missing: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      const position = localePosition[callee];
      if (position !== undefined && node.arguments.length <= position) {
        missing.push(`${callee} at ${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return missing;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

describe('U-F15 formatter call sites carry the locale (Ticket 65, plan 4.3 item 7)', () => {
  it('finds a call that drops the locale in a fixture, so the guard cannot pass silently', () => {
    const fixture = [
      "import { formatTaka, formatSignedTaka } from './lib/catalog';",
      "import { formatDateTime, formatDate } from './lib/dateTime';",
      "export const a = formatTaka('1.00', '৳');",
      "export const b = formatSignedTaka('1.00', '৳');",
      "export const c = formatDateTime('2026-09-27T11:00:00Z');",
      "export const d = formatDate('2026-09-27');",
      "export const ok = [formatTaka('1.00', '৳', 'bn'), formatSignedTaka('1.00', '৳', 'bn'), formatDateTime('x', 'bn'), formatDate('x', 'bn')];",
    ].join('\n');

    expect(callsWithoutLocale('fixture.ts', fixture).map((entry) => entry.split(' at ')[0])).toEqual([
      'formatTaka', 'formatSignedTaka', 'formatDateTime', 'formatDate',
    ]);
  });

  it('passes the locale in every call under src/', () => {
    const root = path.join(import.meta.dirname, '../src');
    const missing = sourceFiles(root).flatMap((file) => {
      const relative = path.relative(root, file).split(path.sep).join('/');
      // The definitions live in lib/; they are not calls.
      return callsWithoutLocale(relative, readFileSync(file, 'utf8'));
    });
    expect(missing).toEqual([]);
  });

  it('requires the locale of formatMonth by its signature', () => {
    const source = readFileSync(path.join(import.meta.dirname, '../src/lib/dateTime.ts'), 'utf8');
    expect(source).toMatch(/export function formatMonth\(instant: [^,)]+, locale: (?:Locale|'bn' \| 'en')\)/);
  });
});
