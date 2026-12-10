import { describe, expect, it } from 'vitest';
import { javaStrip, noteMaxLength, noteProblem } from '../src/lib/noteText';

describe('Shared note rule (Ticket 37 D10, Ticket 41 D10)', () => {
  it('allows at most 500 UTF-16 units', () => {
    expect(noteMaxLength).toBe(500);
  });

  it.each([
    ['empty', '', 'required'],
    ['whitespace only', ' \t\n\u2003\u3000 ', 'required'],
    ['501 units after strip', `  ${'x'.repeat(501)}  `, 'tooLong'],
    ['499 units and an emoji (501)', `${'x'.repeat(499)}😀`, 'tooLong'],
    ['a tab inside', 'stock\tcheck', 'control'],
    ['a DEL inside', 'stock\u007Fcheck', 'control'],
    ['a lone high surrogate inside', 'a\uD83Db', 'control'],
    ['a lone low surrogate at the end', 'stock\uDE00', 'control'],
    ['500 units after strip', ` ${'x'.repeat(500)}\n`, null],
    ['498 units and an emoji (500)', `${'x'.repeat(498)}😀`, null],
    ['one character', 'x', null],
    ['a line feed inside', 'line one\nline two', null],
    ['a no-break space only', '\u00A0', null],
  ] as const)('checks a note that is %s', (_, note, problem) => {
    expect(noteProblem(note)).toBe(problem);
  });

  it('strips exactly Java\'s whitespace, keeping and counting U+00A0, U+2007, U+202F and U+FEFF', () => {
    expect(javaStrip('\u001C\t x \r\n\u001F')).toBe('x');
    for (const kept of ['\u00A0', '\u2007', '\u202F', '\uFEFF']) {
      expect(javaStrip(` ${kept}x${kept} `)).toBe(`${kept}x${kept}`);
      expect(javaStrip(`${kept}${'x'.repeat(499)}`).length).toBe(500);
    }
    expect(noteProblem(`\u00A0${'x'.repeat(500)}`)).toBe('tooLong');
  });
});
