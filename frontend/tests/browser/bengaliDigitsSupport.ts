/**
 * Ticket 65 helpers for the specs that type or send Bengali digits (plan 2.2 and 4.4). Synthetic values only; the Latin
 * form of a value is always computed here, so a test compares the two forms of the same value in its own run.
 */

const bengaliZero = 0x09e6;

/** The Bengali-digit spelling of a Latin digit string (`01711000000` → eleven Bengali digits); other characters stay. */
export function bengaliOf(latin: string): string {
  return latin.replace(/[0-9]/g, (digit) => String.fromCharCode(bengaliZero + Number(digit)));
}

/** An unused synthetic mobile number: exactly eleven Latin digits, random (the stored form is always Latin). */
export function freshMobile(): string {
  return `019${String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0')}`;
}
