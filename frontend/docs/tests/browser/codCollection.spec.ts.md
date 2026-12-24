# `tests/browser/codCollection.spec.ts`

Source: [`../../../tests/browser/codCollection.spec.ts`](../../../tests/browser/codCollection.spec.ts)

## Purpose

Ticket 42's recording and voiding of Cash on Delivery collections against the real jar, PostgreSQL and the built Next server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-42-01, `@smoke` | both | K checks out; D1's delivery has no cash field, sends only the version and records no cash; D1 cannot reach the staff detail; M records from Cash to record; persists; D1's record and void are 403; K sees no payment data. |
| E2E-42-02 | both | An Admin records a shortfall (pickup minute) and an excess with notes; figures persist; the guests see no note or collection figures, and the excess refund request; guest answers, URLs, titles, storage, console and log stay clean. |
| E2E-42-06 | both | M records ten times the total, A voids it and records the right amount; history keeps both, only the active one counts. Markup note and reason are text; neither they nor the amount reach K, URLs, titles, storage, console or log. |
| E2E-42-11 | Chrome | A records first; M's stale page is 409 and shows A's entry; one row. |
| E2E-42-21 | both | Record and void by keyboard: labels, alerts, focus return, announcements, 44 px targets, no overflow at 375 px (and the collected detail at 1280 px). |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number.
- `collectionTotal` reads the whole schema: safe only with one worker.
- Log scans start at an offset taken at the start of the case and drop `@timestamp`, whose digits can match an amount.

Helper: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).
