import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Where the locale argument sits (zero-based) in each formatter that takes one. */
const localePosition: Record<string, number> = { formatTaka: 2, formatSignedTaka: 2, formatDateTime: 1, formatDate: 1, formatMonth: 1 };

function parse(fileName: string, source: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true,
    fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

const position = (file: ts.SourceFile, node: ts.Node) =>
  `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

/** Every call of the five formatters in `file` that does not pass the locale argument, as `name at line`. */
function callsWithoutLocale(file: ts.SourceFile): string[] {
  const missing: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      const locale = localePosition[callee];
      if (locale !== undefined && node.arguments.length <= locale) missing.push(`${callee} at ${position(file, node)}`);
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

const root = path.join(import.meta.dirname, '../src');
const parsed = new Map<string, ts.SourceFile>();

/** The files under src/ that `wanted` picks, each parsed at most once; the file name is the path relative to src/. */
function sources(wanted: (file: string, source: string) => boolean): ts.SourceFile[] {
  return sourceFiles(root).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    if (!wanted(file, source)) return [];
    if (!parsed.has(file)) parsed.set(file, parse(path.relative(root, file).split(path.sep).join('/'), source));
    return [parsed.get(file)!];
  });
}

/** The attributes a visitor reads or hears. */
const readAttributes = ['aria-label', 'placeholder', 'title', 'alt'];
const passThrough = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken];

/**
 * Every text with a letter that `file` writes straight into what it renders, so it stays the same in both languages:
 * JSX text, the literals of a JSX expression and of a read attribute, as `"text" at line`.
 */
function writtenText(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    if (/\p{L}/u.test(text)) found.push(`${JSON.stringify(text.trim())} at ${position(file, node)}`);
  };
  const literals = (node: ts.Expression) => {
    if (ts.isStringLiteralLike(node)) report(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      report(node, [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(''));
      for (const span of node.templateSpans) literals(span.expression);
    } else if (ts.isParenthesizedExpression(node)) literals(node.expression);
    else if (ts.isConditionalExpression(node)) {
      literals(node.whenTrue);
      literals(node.whenFalse);
    } else if (ts.isBinaryExpression(node) && passThrough.includes(node.operatorToken.kind)) {
      literals(node.left);
      literals(node.right);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) report(node, node.text);
    else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression) literals(node.expression);
    else if (ts.isJsxAttribute(node) && readAttributes.includes(node.name.getText()) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (value) literals(value);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('U-F15 formatter call sites carry the locale (Ticket 65, plan 4.3 item 7)', () => {
  it('finds a call that drops the locale in a fixture, so the guard cannot pass silently', () => {
    const fixture = [
      "import { formatTaka, formatSignedTaka } from './lib/catalog';",
      "import { formatDateTime, formatDate, formatMonth } from './lib/dateTime';",
      "export const a = formatTaka('1.00', '৳');",
      "export const b = formatSignedTaka('1.00', '৳');",
      "export const c = formatDateTime('2026-09-27T11:00:00Z');",
      "export const d = formatDate('2026-09-27');",
      "export const e = formatMonth('2026-09-27T11:00:00Z');",
      "export const ok = [formatTaka('1.00', '৳', 'bn'), formatSignedTaka('1.00', '৳', 'bn'), formatDateTime('x', 'bn'), formatDate('x', 'bn'), formatMonth('x', 'bn')];",
    ].join('\n');

    expect(callsWithoutLocale(parse('fixture.ts', fixture)).map((entry) => entry.split(' at ')[0])).toEqual([
      'formatTaka', 'formatSignedTaka', 'formatDateTime', 'formatDate', 'formatMonth',
    ]);
  });

  it('passes the locale in every call under src/', () => {
    // Only a file that names a formatter can call it. The definitions live in lib/; they are not calls.
    const callers = sources((_, source) => Object.keys(localePosition).some((name) => source.includes(name)));
    expect(callers.length).toBeGreaterThan(0);
    expect(callers.flatMap(callsWithoutLocale)).toEqual([]);
  });
});

describe('text a visitor reads comes from the message catalogs (Ticket 69 G69-48)', () => {
  it('finds each way of writing text into a component in a fixture, and passes catalog text, symbols and other attributes', () => {
    const fixture = [
      'export const Bad = ({ a, t }) => <div>',
      '  Plain text',
      "  {'In braces'}",
      "  {a ? 'When true' : 'When false'}",
      "  {a && 'After and'}{a || 'After or'}{a ?? 'After nullish'}",
      "  {('In parentheses')}{a + ' joined'}",
      '  {\`Template ${a}\`}{\`${a ? "Inside a template" : ""}\`}',
      '  <img alt="Alt text" />',
      "  <input placeholder={'Placeholder text'} />",
      "  <abbr title={a ? 'Title text' : t('title')} />",
      '  <nav aria-label="Label text" />',
      '  <p>বাংলা</p>',
      '</div>;',
      'export const Good = ({ a, t }) => <div className="card" id={a ? "first" : "second"} aria-label={t("label")}>',
      "  {t('title')} ৳ 1.00 · {a && t('more')}{' '}{a === 'ADMIN' ? <b>{t('admin')}</b> : null}{\`${a} / 2\`}",
      '</div>;',
    ].join('\n');

    expect(writtenText(parse('fixture.tsx', fixture)).map((entry) => entry.split(' at ')[0])).toEqual([
      '"Plain text"', '"In braces"', '"When true"', '"When false"', '"After and"', '"After or"', '"After nullish"',
      '"In parentheses"', '"joined"', '"Template"', '"Inside a template"', '"Alt text"', '"Placeholder text"', '"Title text"',
      '"Label text"', '"বাংলা"',
    ]);
  });

  it('writes no text straight into a component under src/', () => {
    const components = sources((file) => file.endsWith('.tsx'));
    expect(components.length).toBeGreaterThan(0);
    expect(components.flatMap(writtenText)).toEqual([]);
  });
});
