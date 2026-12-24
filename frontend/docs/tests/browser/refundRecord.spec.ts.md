# `tests/browser/refundRecord.spec.ts`

Source: [`../../../tests/browser/refundRecord.spec.ts`](../../../tests/browser/refundRecord.spec.ts)

## Purpose

Ticket 36's recording of a Refund as sent against the real jar, PostgreSQL and the built Next server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-36-01, `@smoke` | both | In a Los Angeles browser, M records an approval from Refunds to send, dated two days back, with a markup reference and two-line note; persists; a resend is 409; K sees no evidence; URLs, titles, storage, console, answers and log stay clean. |
| E2E-36-02 (account) | both | A second Refund below its approval closes the rest; totals add up, void stays blocked, only the rest can be asked; K sees no evidence, and no reference or note reaches a URL, title, storage, console or log. |
| E2E-36-02 (guest) | both | The same on a guest Order: the guest sees "Refunded" and the button again, and no evidence, staff name or log-secret value in the page, answers, URLs, storage, console or log. |
| E2E-36-03 | Chrome | A records first; M's press is 409, shows A's Refund; one Refund. |
| E2E-36-21 | both | Record by keyboard; Enter in the reference saves nothing; labels, targets and layout. |
| E2E-36-10 | Chrome | The answer to a record is lost; the page says it went through; one Refund. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number.
- Cases that compare dates fail near Dhaka midnight by design (`dhakaDay`).
- Log scans start at an offset taken at the start of the case; money is dated two days back so that the log's UTC times cannot hold the date.

Helper: [`refundSupport.ts`](refundSupport.ts.md).
