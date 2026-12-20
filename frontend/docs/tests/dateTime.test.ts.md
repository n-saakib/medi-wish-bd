# `tests/dateTime.test.ts`

Source: [`tests/dateTime.test.ts`](../../tests/dateTime.test.ts)

Unit checks for [`formatDateTime`](../src/lib/dateTime.ts.md): three UTC instants render in Asia/Dhaka as `27 Sep 2026, 5:00 pm`, `9 Oct 2026, 12:30 am` (the date rolls over) and `8 Oct 2026, 12:05 pm`.

## Ticket 16

Ticket 16 verifies the calendar-date formatter without viewer-timezone shifting; existing Dhaka instant cases remain.

## Ticket 42

U-F2: `dhakaInputValue` shows instants on the Dhaka wall clock floored to the minute (including midnight and the UTC day boundary); `instantFromDhakaInput` reads Dhaka values as whole-minute UTC instants, round-trips, and refuses empty, date-only, seconds, impossible and out-of-range values.

## Ticket 36

U-F2: `dhakaDateValue` shows instants and `Date`s as the Dhaka calendar date, including the 18:00 UTC roll-over, year end and leap day. These rows run with `process.env.TZ` set to `America/Los_Angeles` (restored afterwards, and checked by a local-date row) so a local-getter bug fails on a Bangladesh-zone machine too (plan U-F1).

## Ticket 65

U-F6 (test-first, 2026-12-20; red until T2): `formatDateTime`, `formatDate` and the new `formatMonth` take a locale. Under `TZ=Pacific/Kiritimati` the `bn` output is the exact Bengali-digit text (`day month year, hour:minute dayPeriod`, no ` এ `, no double space, no ASCII digit); `en` is byte-identical with the locale passed or omitted; the ISO helpers stay ASCII.
