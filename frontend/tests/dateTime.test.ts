import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dhakaDateValue, dhakaInputValue, formatDate, formatDateTime, formatMonth, instantFromDhakaInput,
} from '../src/lib/dateTime';

describe('formatDateTime', () => {
  it.each([
    ['2026-09-27T11:00:00Z', '27 Sep 2026, 5:00 pm'],
    ['2026-10-08T18:30:00Z', '9 Oct 2026, 12:30 am'],
    ['2026-10-08T06:05:00Z', '8 Oct 2026, 12:05 pm'],
  ])('shows %s in Asia/Dhaka as the designs do', (instant, shown) => {
    expect(formatDateTime(instant)).toBe(shown);
  });
});

it('formats a calendar date without shifting it across timezones', () => {
  expect(formatDate('2026-10-10')).toBe('10 Oct 2026');
});

describe('Asia/Dhaka datetime-local values (Ticket 42 U-F2)', () => {
  it.each([
    ['2026-12-10T05:30:45.123456Z', '2026-12-10T11:30'],
    ['2026-12-10T18:00:00Z', '2026-12-11T00:00'],
  ])('shows %s as the Dhaka wall clock %s, floored to the minute', (instant, value) => {
    expect(dhakaInputValue(instant)).toBe(value);
  });

  it('reads 2026-12-11T00:00 as Dhaka time, the UTC instant 2026-12-10T18:00:00Z with whole minutes', () => {
    expect(instantFromDhakaInput('2026-12-11T00:00')).toBe('2026-12-10T18:00:00Z');
  });

  it.each(['', '2026-12-10T11:30:15', '2026-02-30T10:00', '2026-12-10T11:60'])(
    'refuses %j', (value) => {
      expect(instantFromDhakaInput(value)).toBeNull();
    });
});

describe('Asia/Dhaka calendar dates (Ticket 36 U-F2)', () => {
  // Plan U-F1: a non-Dhaka machine zone, so a local-getter bug fails on a Bangladesh-zone machine too.
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it('runs under a zone where the local date differs from the Dhaka date', () => {
    expect(new Date('2026-12-10T18:00:00Z').getDate()).toBe(10);
  });

  it.each([
    ['2026-12-10T05:30:45.123456Z', '2026-12-10'],
    ['2026-12-10T17:59:59Z', '2026-12-10'],
    ['2026-12-10T18:00:00Z', '2026-12-11'],
    ['2026-12-31T18:00:00Z', '2027-01-01'],
  ])('shows %s as the Dhaka date %s, whatever the machine zone', (instant, date) => {
    expect(dhakaDateValue(instant)).toBe(date);
  });

  it('reads a Date as well as an instant text', () => {
    expect(dhakaDateValue(new Date('2026-12-14T17:59:59Z'))).toBe('2026-12-14');
    expect(dhakaDateValue(new Date('2026-12-14T18:00:00Z'))).toBe('2026-12-15');
  });
});

describe('U-F6 date formatting by locale (Ticket 65)', () => {
  // A zone far from Dhaka: the Dhaka wall clock and the calendar dates must not move with the machine.
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'Pacific/Kiritimati'; });
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it.each([
    ['2026-09-27T11:00:00Z', '২৭ সেপ্টেম্বর ২০২৬, ৫:০০ PM'],
    ['2026-12-19T18:00:00Z', '২০ ডিসেম্বর ২০২৬, ১২:০০ AM'],
  ])('bn shows %s in Asia/Dhaka as %s (no comma after the month, no "এ" before the time)', (instant, shown) => {
    const formatted = formatDateTime(instant, 'bn');
    expect(formatted).toBe(shown);
    expect(formatted).not.toContain(' এ ');
    expect(formatted).not.toContain('  ');
    expect(formatted).not.toMatch(/[0-9]/);
  });

  it('bn date only and month cells', () => {
    expect(formatDate('2026-12-20', 'bn')).toBe('২০ ডিসেম্বর ২০২৬');
    expect(formatMonth('2026-09-15T11:00:00Z', 'bn')).toBe('সেপ্টেম্বর ২০২৬');
    expect(formatMonth('2026-09-15T11:00:00Z', 'en')).toBe(
      new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' }).format(new Date('2026-09-15T11:00:00Z')));
  });

  it('en 2026-10-08T18:30:00Z is byte-identical with the locale passed and omitted', () => {
    expect(formatDateTime('2026-10-08T18:30:00Z', 'en')).toBe('9 Oct 2026, 12:30 am');
    expect(formatDateTime('2026-10-08T18:30:00Z')).toBe('9 Oct 2026, 12:30 am');
  });
});
