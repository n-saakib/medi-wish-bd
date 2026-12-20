import { describe, expect, it } from 'vitest';
import { digitHandlers, latinDigits } from '../src/lib/digits';

describe('U-F12 latinDigits (Ticket 65)', () => {
  it.each([...'০১২৩৪৫৬৭৮৯'].map((digit, index) => [digit, String(index)]))('maps %s to %s', (digit, latin) => {
    expect(latinDigits(digit)).toBe(latin);
  });

  it('maps mixed text and nothing else', () => {
    expect(latinDigits('০১৭-১২৩ ab')).toBe('017-123 ab');
    expect(latinDigits('৳১,০৪০.৫০')).toBe('৳1,040.50');
  });

  it('leaves Latin text, letters, joiners and other Bengali characters byte-equal', () => {
    for (const text of ['', '01712345678', 'Napa 500', 'নাপা', 'ক্ষ ন্ত্র র্য হ্ম', 'a\u200Db\u200Cc', '৳', '٠١٢', '０１２']) {
      expect(latinDigits(text)).toBe(text);
    }
  });

  it('is idempotent and handles a long string', () => {
    const long = '১২৩৪৫৬৭৮৯০'.repeat(1000);
    expect(latinDigits(long)).toBe('1234567890'.repeat(1000));
    expect(latinDigits(latinDigits(long))).toBe(latinDigits(long));
  });
});

/** A controlled-input event whose `isComposing` flag and current value are chosen by the test. */
function inputEvent(value: string, isComposing: boolean, selectionStart = value.length) {
  const setSelectionRange = (start: number, end: number) => { target.selection = [start, end]; };
  const target = { value, selectionStart, selectionEnd: selectionStart, setSelectionRange, selection: [] as number[] };
  return { event: { target, currentTarget: target, nativeEvent: { isComposing } } as never, target };
}

describe('U-F12 digitHandlers (Ticket 65, plan 4.4)', () => {
  it('stores the raw text while an IME composition is open', () => {
    const stored: string[] = [];
    const { event } = inputEvent('০১৭', true);
    digitHandlers((value) => stored.push(value)).onChange(event);
    expect(stored).toEqual(['০১৭']);
  });

  it('stores the Latin text for a change outside composition and restores the caret to its offset', () => {
    const stored: string[] = [];
    const { event, target } = inputEvent('০১৭১২', false, 2);
    digitHandlers((value) => stored.push(value)).onChange(event);
    expect(stored).toEqual(['01712']);
    expect(target.selection).toEqual([2, 2]);
  });

  it('stores Latin text on compositionend and on blur', () => {
    const stored: string[] = [];
    const handlers = digitHandlers((value) => stored.push(value));
    handlers.onCompositionEnd(inputEvent('০১৭', true).event);
    handlers.onBlur(inputEvent('১০৪০.৫০', false).event);
    expect(stored).toEqual(['017', '1040.50']);
  });

  it('leaves Latin typing unchanged', () => {
    const stored: string[] = [];
    digitHandlers((value) => stored.push(value)).onChange(inputEvent('01712345678', false).event);
    expect(stored).toEqual(['01712345678']);
  });
});
