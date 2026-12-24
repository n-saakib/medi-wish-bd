# `tests/browser/refunds.spec.ts`

Source: [`../../../tests/browser/refunds.spec.ts`](../../../tests/browser/refunds.spec.ts)

## Purpose

Ticket 35's refund requests and reviews, and who may run the money commands, against the real jar, PostgreSQL and the built Next server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-35-01, `@smoke` | both | K asks; M approves less from the Refunds tab; K sees "not sent yet"; D1's review is 403; markup reasons are text; reasons and amounts stay out of URLs, titles, storage, console and log; an excess request shows to K and M. |
| E2E-35-02 | both | The guest asks, A rejects, the guest reads the reason and asks again; the same privacy and markup checks. |
| E2E-35-04 | Chrome | Cash changes under K's open dialog; K gets the excess request; 4.00 approved; void hidden and refused. |
| E2E-35-12 | Chrome | A second review is 409 and the first decision stays. |
| E2E-35-11, E2E-36-11, E2E-42-14 | Chrome | A Moderator is demoted with three money dialogs open; each command is 401, goes to sign-in and writes nothing. |
| E2E-35-15 | Chrome | Staff can neither review nor record the refund of their own Order, on screen or by a crafted request; another can. |
| E2E-35-21 | both | Request, approve and reject by keyboard; labels, announcements, 44 px targets, no overflow at 375 px; layout at 1280 px. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number and Refunds rows are shown on the page the API reports.
- The privacy cases use a 250.00 Product so amounts do not match other digits in the log.
- Log scans start at an offset taken at the start of the case.

Helper: [`refundSupport.ts`](refundSupport.ts.md).
