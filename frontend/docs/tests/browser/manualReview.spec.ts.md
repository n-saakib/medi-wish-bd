# `tests/browser/manualReview.spec.ts`

Source: [`../../../tests/browser/manualReview.spec.ts`](../../../tests/browser/manualReview.spec.ts)

## Purpose

Ticket 37's manual Order review (the Review tab and the Manual review card) against the real API. All three cases run on Chrome and Edge.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-37-01, `@smoke` | both | A flagged Order appears under Review, is approved once and stays approved after a reload; it leaves Review, can still be confirmed; a plain Order is under Placed as Not needed; the Customer sees no reviewer or review text; one approval row, no rejection notice. |
| E2E-37-02 | both | An empty rejection reason is refused; rejecting cancels the Customer and the guest Order; the reason is staff-only (markup shown as text); the guest gets one rejection SMS with the reason; no money moves; nothing private in URLs, titles, storage, console or the API log. |
| E2E-37-21 | both | Review tab, approve and reject dialogs by keyboard, layout at 375 and 1280 px; a failed Review tab load recovers with **Try again**. |

## Data and limits

- The queues are global, so each case finds its own Orders by Tracking Number.
- Flagged and plain Orders come from [`manualReviewSupport.ts`](manualReviewSupport.ts.md).
- No Tracking Number, Order id, password, reason or recipient is written to a title or message.
