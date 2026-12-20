import type { ChangeEvent, CompositionEvent, FocusEvent } from 'react';

const bengaliZero = 0x09e6;

/** Maps the Bengali digits ০–৯ (U+09E6–U+09EF) to 0–9 and changes nothing else: letters, joiners and other scripts pass. */
export function latinDigits(text: string): string {
  return text.replace(/[\u09E6-\u09EF]/g, (digit) => String(digit.charCodeAt(0) - bengaliZero));
}

type DigitTarget = HTMLInputElement;

/**
 * Writes the Latin text into the field itself, so React does not replace the value and move the caret, then stores it.
 * With `onlyIfChanged` (the compositionend and blur paths) a value that is already Latin is left alone: storing it would
 * run the caller's `set` side effects, such as clearing a field error, although nothing changed.
 */
function storeLatin(target: DigitTarget, set: (value: string) => void, keepCaret: boolean, onlyIfChanged: boolean): void {
  const latin = latinDigits(target.value);
  if (onlyIfChanged && latin === target.value) return;
  if (latin !== target.value) {
    const { selectionStart, selectionEnd } = target;
    target.value = latin;
    // The map keeps the length, so the offsets stay valid.
    if (keepCaret && selectionStart !== null && selectionEnd !== null) target.setSelectionRange(selectionStart, selectionEnd);
  }
  set(latin);
}

/**
 * Handlers for a controlled typed numeric field (mobile number, Tracking Number, money amount, quantity) that accepts Bengali
 * digits and keeps Latin ones. While an IME composition is open the text is stored as typed, because replacing it would cancel
 * the composition; it turns Latin when the composition ends or the field loses focus, and `set` is called on those two events only when the text changes. Validation and requests must read
 * `latinDigits(value)`. Never use these on passwords or search boxes.
 */
export function digitHandlers(set: (value: string) => void) {
  return {
    onChange: (event: ChangeEvent<DigitTarget>) => {
      if (event.nativeEvent && (event.nativeEvent as InputEvent).isComposing) set(event.target.value);
      else storeLatin(event.target, set, true, false);
    },
    onCompositionEnd: (event: CompositionEvent<DigitTarget>) => storeLatin(event.currentTarget, set, true, true),
    onBlur: (event: FocusEvent<DigitTarget>) => storeLatin(event.currentTarget, set, false, true),
  };
}
