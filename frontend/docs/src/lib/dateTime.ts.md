# `src/lib/dateTime.ts`

Source: [`src/lib/dateTime.ts`](../../../src/lib/dateTime.ts)

## Purpose

Formats audit timestamps the way the page designs show them, in Asia/Dhaka: `27 Sep 2026, 5:00 pm`. The product and role change histories share it, so both read the same and neither depends on the viewer's time zone.

## Export

### `formatDateTime(instant)`

Takes an ISO instant from the API and returns day, short month, year, then a 12-hour time with a lowercase `am`/`pm`. It assembles `Intl.DateTimeFormat('en')` parts rather than using `en-GB`, whose short September is `Sept`.

## Use cases and boundaries

Used by [`ProductEditor`](../catalog/ProductEditor.tsx.md) inside a `<time dateTime>` that keeps the original instant, and by [`UserRoleForm`](../admin/UserRoleForm.tsx.md). It formats only; callers keep the instant.

## Verification

[`tests/dateTime.test.ts`](../../tests/dateTime.test.ts.md) covers afternoon, after-midnight and just-after-noon Dhaka times. `tests/catalogPages.test.ts` and `tests/UserRoleForm.test.ts` assert the rendered history text.

## Ticket 16

formatDate renders a YYYY-MM-DD calendar date as 10 Oct 2026 in UTC so viewer timezone does not shift the date; formatDateTime retains Dhaka audit-instant rendering.

## Ticket 42

`dhakaInputValue(instant)` returns the `datetime-local` value `YYYY-MM-DDTHH:mm` of an instant on the Asia/Dhaka wall clock (fixed UTC+06:00), floored to the minute. `instantFromDhakaInput(value)` reads such a value as Dhaka time and returns the UTC instant `YYYY-MM-DDTHH:mm:00Z`, or null for an empty, malformed or impossible value. Both are independent of the viewer's timezone. Verified by [`tests/dateTime.test.ts`](../../tests/dateTime.test.ts.md) (U-F2).

## Ticket 36

`dhakaDateValue(instant)` is the Asia/Dhaka calendar date `YYYY-MM-DD` of an instant, text or `Date` (the first ten characters of `dhakaInputValue`). The Record refund dialog uses it for the date field's `min` (the day the active collection was collected) and `max` (today), and the staff projection uses it to refuse a `refundedOn` after the day the Refund was recorded. Independent of the viewer's timezone. Verified by [`tests/dateTime.test.ts`](../../tests/dateTime.test.ts.md).

## Ticket 65

`formatDateTime(instant, locale = 'en')` and `formatDate(isoDate, locale = 'en')` take an optional trailing locale; `en` (and an omitted locale) returns today's text byte for byte. `bn` joins `Intl.DateTimeFormat('bn-BD', { numberingSystem: 'beng' }).formatToParts` itself, because `.format()` adds a comma after the month and an "এ" before the time: `২৭ সেপ্টেম্বর ২০২৬, ৫:০০ PM` (Asia/Dhaka, long month names, the day period as ICU gives it) and, for a date only, `২০ ডিসেম্বর ২০২৬`. New `formatMonth(instant, locale)` (the locale is required) replaces the three admin month cells: `Sep 2026` in `en`, `সেপ্টেম্বর ২০২৬` in `bn`. The input helpers (`dhakaInputValue`, `dhakaDateValue`, `instantFromDhakaInput`) stay ASCII. Covered by `tests/dateTime.test.ts` (U-F6).
