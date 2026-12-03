import { describe, expect, it } from 'vitest';
import { typo, word } from './browser/searchSupport';

// Every Ticket 19 browser spec isolates its data by `word()` and builds its typo cases with `typo()`; a broken helper
// would make those specs match each other's Products or test no typo at all.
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
});
