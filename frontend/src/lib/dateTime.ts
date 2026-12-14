const dhaka = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});

/** An audit instant in Asia/Dhaka as the page designs show it: "27 Sep 2026, 5:00 pm". */
export function formatDateTime(instant: string): string {
  const parts = dhaka.formatToParts(new Date(instant));
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === name)?.value ?? '';
  return `${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()}`;
}

/** A calendar date without shifting it through the viewer's timezone. */
export function formatDate(isoDate: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(`${isoDate}T12:00:00Z`));
}

/** Asia/Dhaka is a fixed UTC+06:00 (no daylight saving). */
const dhakaOffsetMs = 6 * 60 * 60 * 1000;
const dhakaInputPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * `instant` as the `datetime-local` value `YYYY-MM-DDTHH:mm` on the Asia/Dhaka wall clock, floored to the minute
 * (Ticket 42 D23). Independent of the viewer's timezone.
 */
export function dhakaInputValue(instant: string | number | Date): string {
  return new Date(new Date(instant).getTime() + dhakaOffsetMs).toISOString().slice(0, 16);
}

/**
 * The UTC instant `YYYY-MM-DDTHH:mm:00Z` of a `datetime-local` value read as Asia/Dhaka time, or null for an empty,
 * malformed or impossible value (such as `2026-02-30T10:00`).
 */
export function instantFromDhakaInput(value: string): string | null {
  if (!dhakaInputPattern.test(value)) return null;
  const local = Date.parse(`${value}:00Z`);
  if (Number.isNaN(local) || new Date(local).toISOString().slice(0, 16) !== value) return null;
  return new Date(local - dhakaOffsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * `instant` as the calendar date `YYYY-MM-DD` on the Asia/Dhaka calendar (Ticket 36 D7): the date input's value, its bounds
 * and today. Independent of the viewer's timezone.
 */
export function dhakaDateValue(instant: string | number | Date): string {
  return dhakaInputValue(instant).slice(0, 10);
}
