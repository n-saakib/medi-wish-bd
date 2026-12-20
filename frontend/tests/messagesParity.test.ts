import { describe, expect, it } from 'vitest';
import {
  checkFixture, compareCatalogs, describeProblems, formatEveryMessage, readCatalogFile, readFixture,
  type Catalog, type CatalogFixture, type Problem,
} from './messageCatalogs';

/*
 * Ticket 65 U-F3 (the real catalogs) and U-F4 (the comparer catches breakage). The real-file cases are red until T2
 * creates `messages/bn.json` and, for the content rules, until T3 replaces its scaffold copy of English with the
 * translation (the plan's first parity run is T3's). The comparer cases run on small in-test catalogs and pass today.
 */

const only = (problems: Problem[], ...rules: string[]) => describeProblems(problems.filter((problem) => rules.includes(problem.rule)));

describe('U-F4 the comparer catches breakage', () => {
  const fixture: CatalogFixture = {
    numericArguments: [
      { key: 'shop.itemCount', argument: 'count', valueType: 'number' },
      { key: 'shop.percent', argument: 'value', valueType: 'integerString' },
      { key: 'shop.page', argument: 'page', valueType: 'number' },
      { key: 'shop.page', argument: 'total', valueType: 'number' },
    ],
    formatExampleKeys: ['shop.example'],
    identicalInBothCatalogsKeys: ['shop.brand'],
  };
  const en: Catalog = {
    shop: {
      brand: 'Medi Wish',
      itemCount: '{count, plural, =0 {No items} one {# item} other {# items}}',
      total: 'Total {amount}',
      pick: '{kind, select, a {Alpha} b {Beta} other {Other}}',
      note: 'Read <b>this</b> now',
      percent: 'Save {value}%',
      page: 'Page {page} of {total}',
      limit: 'Up to 99 items',
      example: 'Enter like 125.50',
    },
  };
  const good = (): { shop: Record<string, string> } => ({
    shop: {
      brand: 'Medi Wish',
      itemCount: '{count, plural, =0 {কোনো আইটেম নেই} one {# আইটেম} other {# আইটেম}}',
      total: 'মোট {amount}',
      pick: '{kind, select, a {আলফা} b {বিটা} other {অন্য}}',
      note: '<b>এটি</b> এখন পড়ুন',
      percent: '{value, number}% ছাড়',
      page: 'পৃষ্ঠা {page, number} / {total, number}',
      limit: 'সর্বোচ্চ ৯৯টি',
      example: 'যেমন 125.50 লিখুন',
    },
  });
  const withChange = (key: string, value: string | null): Catalog => {
    const copy = good();
    if (value === null) delete copy.shop[key];
    else copy.shop[key] = value;
    return copy;
  };

  it('accepts a correct translation and a fixture that matches English', () => {
    expect(describeProblems(compareCatalogs(en, good(), fixture))).toEqual([]);
    expect(describeProblems(checkFixture(en, fixture))).toEqual([]);
    expect(describeProblems(formatEveryMessage('bn', good(), fixture))).toEqual([]);
  });

  it('reports a missing key, an extra key and an empty value by key path', () => {
    expect(describeProblems(compareCatalogs(en, withChange('limit', null), fixture))).toEqual(['shop.limit: missing-key']);
    const extra = good();
    extra.shop.surplus = 'অতিরিক্ত';
    expect(describeProblems(compareCatalogs(en, extra, fixture))).toEqual(['shop.surplus: extra-key']);
    expect(describeProblems(compareCatalogs(en, withChange('limit', '  '), fixture))).toEqual(['shop.limit: empty-value']);
  });

  it('reports a renamed argument', () => {
    const problems = compareCatalogs(en, withChange('total', 'মোট {sum}'), fixture);
    expect(only(problems, 'arguments-differ')).toEqual(['shop.total: arguments-differ']);
    expect(only(compareCatalogs(en, withChange('itemCount',
      '{number, plural, =0 {শূন্য} one {# আইটেম} other {# আইটেম}}'), fixture), 'arguments-differ')).toEqual(['shop.itemCount: arguments-differ']);
  });

  it('treats {x, number} on a listed pair as correct and requires it', () => {
    expect(describeProblems(compareCatalogs(en, good(), fixture))).toEqual([]);
    expect(only(compareCatalogs(en, withChange('percent', '{value}% ছাড়'), fixture), 'numeric-argument-plain'))
      .toEqual(['shop.percent: numeric-argument-plain']);
    expect(only(compareCatalogs(en, withChange('page', 'পৃষ্ঠা {page} / {total, number}'), fixture), 'numeric-argument-plain'))
      .toEqual(['shop.page: numeric-argument-plain']);
    // A plural branch that writes the argument as `{count}` instead of `#` or `{count, number}` is also plain.
    expect(only(compareCatalogs(en, withChange('itemCount',
      '{count, plural, =0 {কোনো আইটেম নেই} one {{count} আইটেম} other {# আইটেম}}'), fixture), 'numeric-argument-plain'))
      .toEqual(['shop.itemCount: numeric-argument-plain']);
  });

  it('rejects {x, number} on an unlisted (money) argument, which would print NaN', () => {
    const problems = compareCatalogs(en, withChange('total', 'মোট {amount, number}'), fixture);
    expect(only(problems, 'number-on-unlisted-argument')).toEqual(['shop.total: number-on-unlisted-argument']);
    expect(describeProblems(formatEveryMessage('bn', withChange('total', 'মোট {amount, number}'), fixture)))
      .toEqual(['shop.total: nan-output']);
  });

  it('rejects a fixture row naming a key or an argument that English lacks', () => {
    const rotten: CatalogFixture = { ...fixture, numericArguments: [
      ...fixture.numericArguments,
      { key: 'shop.gone', argument: 'count', valueType: 'number' },
      { key: 'shop.total', argument: 'sum', valueType: 'number' },
    ] };
    expect(describeProblems(checkFixture(en, rotten))).toEqual([
      'shop.gone: fixture-key-missing-from-en', 'shop.total: fixture-argument-not-in-message',
    ]);
  });

  it('reports plural, select and tag breakage', () => {
    // A plural without `other` does not even parse, so it is reported as a parse error by key.
    expect(only(compareCatalogs(en, withChange('itemCount',
      '{count, plural, =0 {কোনো আইটেম নেই} one {# আইটেম}}'), fixture), 'parse-error')).toEqual(['shop.itemCount: parse-error']);
    expect(only(compareCatalogs(en, withChange('itemCount',
      '{count, plural, one {# আইটেম} other {# আইটেম}}'), fixture), 'plural-options')).toEqual(['shop.itemCount: plural-options']);
    expect(only(compareCatalogs(en, withChange('itemCount',
      '{count, plural, =0 {কিছু নেই} few {# আইটেম} other {# আইটেম}}'), fixture), 'plural-options')).toEqual(['shop.itemCount: plural-options']);
    expect(only(compareCatalogs(en, withChange('pick',
      '{kind, select, a {আলফা} b {বিটা} c {গামা} other {অন্য}}'), fixture), 'select-options')).toEqual(['shop.pick: select-options']);
    expect(only(compareCatalogs(en, withChange('note', 'এটি এখন পড়ুন'), fixture), 'tags-differ')).toEqual(['shop.note: tags-differ']);
  });

  it('reports an ASCII digit outside the format-example allowlist and a value with no Bengali script', () => {
    expect(only(compareCatalogs(en, withChange('limit', 'সর্বোচ্চ 99টি'), fixture), 'ascii-digit')).toEqual(['shop.limit: ascii-digit']);
    expect(only(compareCatalogs(en, withChange('example', 'যেমন ১২৫.৫০ লিখুন'), fixture), 'ascii-digit')).toEqual([]);
    expect(only(compareCatalogs(en, withChange('limit', 'Up to 99 items'), fixture), 'no-bengali-script'))
      .toEqual(['shop.limit: no-bengali-script']);
    expect(only(compareCatalogs(en, withChange('brand', 'Medi Wish'), fixture), 'no-bengali-script')).toEqual([]);
  });

  it('never puts message text in a report', () => {
    const mutated = withChange('total', 'SECRET-VALUE-TEXT {sum}');
    const report = JSON.stringify(compareCatalogs(en, mutated, fixture)) + describeProblems(compareCatalogs(en, mutated, fixture)).join('\n');
    expect(report).not.toContain('SECRET-VALUE-TEXT');
    expect(report).not.toContain('মোট');
  });
});

describe('U-F3 catalog parity (real files)', () => {
  const en = readCatalogFile('en') as Catalog;
  const bn = readCatalogFile('bn');
  const fixture = readFixture();

  /** Fails with one clear line when the Bangla catalog does not exist yet (T2 creates it). */
  const bangla = (): Catalog => {
    if (!bn) throw new Error('messages/bn.json does not exist yet: T2 adds the scaffold and T3 the full translation');
    return bn;
  };

  it('keeps the committed fixture consistent with en.json', () => {
    expect(describeProblems(checkFixture(en, fixture))).toEqual([]);
  });

  it('has exactly the keys of en.json, every value non-empty and parseable', () => {
    const problems = compareCatalogs(en, bangla(), fixture);
    expect(only(problems, 'missing-key', 'extra-key', 'empty-value', 'parse-error')).toEqual([]);
  });

  it('keeps the argument names, plural and select options and rich tags', () => {
    const problems = compareCatalogs(en, bangla(), fixture);
    expect(only(problems, 'arguments-differ', 'plural-options', 'select-options', 'tags-differ')).toEqual([]);
  });

  it('writes {x, number} on exactly the numeric pairs of the fixture', () => {
    const problems = compareCatalogs(en, bangla(), fixture);
    expect(only(problems, 'numeric-argument-plain', 'number-on-unlisted-argument')).toEqual([]);
  });

  it('keeps ASCII digits only in the format examples and writes Bengali script everywhere else', () => {
    // ASCII digits are counted in literal text only (the parsed AST), so a plural selector such as =0 never counts.
    const problems = compareCatalogs(en, bangla(), fixture);
    expect(only(problems, 'ascii-digit', 'no-bengali-script')).toEqual([]);
  });

  it('formats every Bangla message with synthetic arguments of the recorded type and never prints NaN', () => {
    expect(describeProblems(formatEveryMessage('bn', bangla(), fixture))).toEqual([]);
  });

  it('formats every English message the same way (the baseline for the check)', () => {
    expect(describeProblems(formatEveryMessage('en', en, fixture))).toEqual([]);
  });
});
