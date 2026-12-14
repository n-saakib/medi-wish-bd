import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dhakaDateValue, dhakaInputValue, formatDate, formatDateTime, instantFromDhakaInput } from '../src/lib/dateTime';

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
    ['2026-12-31T18:59:59Z', '2027-01-01T00:59'],
    ['2026-12-10T17:59:59Z', '2026-12-10T23:59'],
  ])('shows %s as the Dhaka wall clock %s, floored to the minute', (instant, value) => {
    expect(dhakaInputValue(instant)).toBe(value);
  });

  it.each([
    ['2026-12-11T00:00', '2026-12-10T18:00:00Z'],
    ['2026-12-10T05:59', '2026-12-09T23:59:00Z'],
    ['2026-01-01T00:00', '2025-12-31T18:00:00Z'],
  ])('reads %s as Dhaka time, the UTC instant %s with whole minutes', (value, instant) => {
    expect(instantFromDhakaInput(value)).toBe(instant);
  });

  it('round-trips a value through its instant', () => {
    for (const value of ['2026-12-10T11:30', '2026-02-28T23:59', '2026-12-11T00:00']) {
      expect(dhakaInputValue(instantFromDhakaInput(value) as string)).toBe(value);
    }
  });

  it.each(['', '2026-12-10', '2026-12-10T11:30:15', '2026-02-30T10:00', '2026-12-10T24:00', '2026-12-10T11:60', 'soon'])(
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
    ['2026-02-28T18:00:00Z', '2026-03-01'],
    ['2028-02-28T18:00:00Z', '2028-02-29'],
  ])('shows %s as the Dhaka date %s, whatever the machine zone', (instant, date) => {
    expect(dhakaDateValue(instant)).toBe(date);
  });

  it('reads a Date as well as an instant text', () => {
    expect(dhakaDateValue(new Date('2026-12-14T17:59:59Z'))).toBe('2026-12-14');
    expect(dhakaDateValue(new Date('2026-12-14T18:00:00Z'))).toBe('2026-12-15');
  });
});
