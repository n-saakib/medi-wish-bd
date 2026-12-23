# `tests/browser/deliveryOutcome.spec.ts`

Source: [`../../../tests/browser/deliveryOutcome.spec.ts`](../../../tests/browser/deliveryOutcome.spec.ts)

## Purpose

Ticket 41's delivery outcomes (Delivered, Couldn't deliver, Arrange retry, Record return) against the real jar, PostgreSQL and the built Next server. Cases 01, 02, 15 and 21 run on Chrome and Edge; 03, 13 and 14 are tagged `@chrome-only`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-41-01, `@smoke` | both | The assignee marks Orders delivered; staff, Customer and guest views agree; no cash field, no private data in delivery answers; another delivery person's Delivered is 404; one row and notice each, money unchanged. |
| E2E-41-02 | both | A failed attempt needs a note; staff send the Order out again and it is delivered; the Customer never sees the note. |
| E2E-41-03 | Chrome | Staff record a return; no refund, restock or catalog change; the Customer sees Returned. |
| E2E-41-13 | Chrome | A failed attempt is stored and its answer lost: the list reload decides, with no second request. |
| E2E-41-14 | Chrome | A demoted delivery person is signed out and writes nothing, then is kept from `/delivery`; staff record the attempt and retry with someone else. |
| E2E-41-15 | both | Notes, addresses and mobiles stay on the pages that need them: markup shown as text, the mobile only in the `tel:` link, no customer identity in delivery answers, no-store answers, clean URLs, storage, console and API log. |
| E2E-41-21 | both | Staff and delivery outcome dialogs and the progress trackers by keyboard at 375 px, layout at 375 and 1280 px. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number; each DeliveryPerson is fresh.
- Fixtures come from [`deliveryOutcomeSupport.ts`](deliveryOutcomeSupport.ts.md) and [`dispatchSupport.ts`](dispatchSupport.ts.md). `outcomeKeysIn` throws on an answer that is not JSON.
- No bare reload or `goto`. No Tracking Number, id, password, recipient or note is written to a title or message.
