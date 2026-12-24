# `tests/browser/reports.spec.ts`

Source: [`../../../tests/browser/reports.spec.ts`](../../../tests/browser/reports.spec.ts)

## Purpose

Ticket 50's **Reports** page (`/staff/reports`) and Ticket 51's **Download CSV**, in the real browser against the packaged API and PostgreSQL.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-50-01, `@smoke` | both | An Order placed Monday, collected Tuesday and refunded Friday shows on each day, in the range and after reload; a guest Order with a distinctive excess collected on an otherwise empty day; only `no-store` reads with `period` or `from`/`to`; no figure or identifier in URL, storage or console. |
| E2E-51-01, `@smoke` | both | Downloaded files for the range, a day and Today equal the screen and the API, hold one row and no personal data; one export per press. |
| E2E-50-16 | Chrome | In a `Pacific/Kiritimati` browser the last allowed day and the shown time are Dhaka's; a later day is refused on the field without a request. |
| E2E-51-14 | Chrome | Other roles cannot read or export; a Moderator demoted or losing the role with the page open gets no file and no figures, and reading stops. |
| E2E-50-21, E2E-51-21 | both | Periods, dates, **Refresh** and **Download CSV** by keyboard; invalid ranges send nothing; failures are announced with focus. |
| E2E-50-22 | both | 375, 768 and 1280 px and 200 % text, also with 11-digit amounts and a failed download: no overflow or overlap, 44 px targets. |

## Data and limits

Helpers: [`reportsSupport.ts`](reportsSupport.ts.md). The schema is shared, so figures are compared as changes, or on days with no other Orders (`emptyReportDays`). Report rules, range validation and the CSV content are also proved by backend tests; refresh schedule, hidden tabs and out-of-order answers by `tests/ReportsView.test.tsx`.
