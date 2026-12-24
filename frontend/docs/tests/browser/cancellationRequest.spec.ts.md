# `tests/browser/cancellationRequest.spec.ts`

Source: [`../../../tests/browser/cancellationRequest.spec.ts`](../../../tests/browser/cancellationRequest.spec.ts)

## Purpose

Ticket 43's cancellation request after dispatch (request, coordination notes and the real outcome) against the real jar, PostgreSQL and the built Next server.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-43-01 | both | Request and note on an Out Order; queue chip; K and D1 see the request but no note, reason or actor; D1's stale Delivered is refused, then Delivered wins; COD collection accepted. Markup notes are text; nothing in URLs, titles, storage, console or log; every Order answer `no-store`. |
| E2E-43-02, `@smoke` | both | An Admin records the request and the return of a guest Order; the guest and D1 see it after a reload; D1's late Delivered writes nothing; staff guest list; the same privacy checks for the guest. |
| E2E-43-04 | Chrome | D1 delivers while the request dialog is open: 409, reload as Delivered, nothing written. |
| E2E-43-21 | both | Request, coordination note and return by keyboard; labels, live regions, 44 px targets, focus ring, no overflow at 375 and 1280 px. |

## Data and limits

- Staff queues are global, so Orders are named by Tracking Number. Each case makes its own DeliveryPerson.
- Every log scan starts from an offset taken at the start of its case.
- No bare reload or `goto`. No Tracking Number, id, password, recipient or note is written to a title or message.

Helpers: [`cancellationRequestSupport.ts`](cancellationRequestSupport.ts.md), [`deliveryOutcomeSupport.ts`](deliveryOutcomeSupport.ts.md).
