/**
 * The free-text note rule shared by the Manual review rejection reason (Ticket 37 D10) and the failed-delivery note
 * (Ticket 41 D10): 1–500 UTF-16 code units after Java's `String.strip()`, no control character but a line feed and no
 * unpaired surrogate, exactly what the server accepts.
 */

/** The longest note, in UTF-16 code units after stripping. */
export const noteMaxLength = 500;
/**
 * Java `Character.isWhitespace`, the set `String.strip()` removes (D10): tab, line feed, U+000B, form feed, carriage
 * return, U+001C–U+001F and the Unicode space separators except the no-break ones (U+00A0, U+2007, U+202F). Unlike
 * `trim()`, U+00A0, U+2007, U+202F and U+FEFF are kept and counted, as the server does.
 */
const javaWhitespace = '\\t\\n\\u000B\\f\\r\\u001C-\\u001F \\u1680\\u2000-\\u2006\\u2008-\\u200A\\u2028\\u2029\\u205F\\u3000';
const javaStripPattern = new RegExp(`^[${javaWhitespace}]+|[${javaWhitespace}]+$`, 'g');
/**
 * Java `Character.isISOControl` except line feed, which a note may hold, and an unpaired surrogate (the server
 * refuses it; with the `u` flag the surrogate range matches only a lone half, not a pair).
 */
const noteControlPattern = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\uD800-\uDFFF]/u;

/** `text` as Java `String.strip()` returns it. Pure. */
export function javaStrip(text: string): string {
  return text.replace(javaStripPattern, '');
}

/** Why a typed note would be refused (D10), or null when the server accepts its stripped form. Pure. */
export function noteProblem(note: string): 'required' | 'tooLong' | 'control' | null {
  const stripped = javaStrip(note);
  if (stripped === '') return 'required';
  if (stripped.length > noteMaxLength) return 'tooLong';
  return noteControlPattern.test(stripped) ? 'control' : null;
}
