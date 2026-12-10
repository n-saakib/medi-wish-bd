# `tests/browser/manualReviewRegression.spec.ts`

Source: [`../../../tests/browser/manualReviewRegression.spec.ts`](../../../tests/browser/manualReviewRegression.spec.ts)

Ticket 37 T6 regression, security and recovery specs in Chrome and Edge.

- **E2E-37-11** (`@security`, `@cross-03-37`, `@cross-08-37`): a Moderator is demoted with the approve dialog open; the approve answers `401` (never `403`) and the page signs out with no review row. Re-promoted, the Moderator signs in again and approves once.
- **E2E-37-12** (`@recovery`): for approve and reject: (a) held, a double click sends one command and the button is disabled; after the release one decision; (b) the answer is lost (`loseFirstResponse`): one detail reload shows the Moderator's decision and the went-through alert, no Try again, exactly one command sent; (c) the send fails: the reload is still pending, so the failure alert and **Try again** show (not went-through); Try again reloads one detail and sends no command; the next attempt succeeds. Rejection notices: one per rejected Order, none for approvals.
- **E2E-37-13** (`@cross-08-37`, `@cross-34-37`): an Admin approves first; the Moderator's stale rejection answers `409 STALE_UPDATE`, the page reloads to the Admin's approval with the stale alert; one approval row, no rejection notice, still Placed.
- **E2E-37-14** (`@security`): Tracking Numbers, reasons (including a markup reason with a line break, shown as literal text and sent verbatim in the SMS), recipients, the Customer's email and the guest password stay out of URLs, titles, web storage, the console and the API log after the test's offset (positive control: the sign-out's correlated status line); Order ids appear only as the `{orderId}` path segment; the detail page is `no-store`; no injected script ran. Each detail page is reloaded only after its first detail read answers, because a reload during the page's in-flight refresh would replay the rotated refresh token and end the session by design.
- **E2E-37-15** (`@outage`, `@recovery`): a failed Review-tab load shows the alert and **Try again** with no rows, no empty state and no "Not needed"; a failed detail load shows the alert, not the card or not-found; Try again recovers both. After another reviewer approves through the API, a reload shows the approval; the Moderator sent no command.
- **E2E-37-16** (`@regression`): after an approval at revision 1, an operator seed sets revision 2 (`setContentsRevision`); the Order is pending again, back in the Review tab (by the API and on the page, `showRow`), History keeps the first approval and the button still reads **Approve**; a second approval leaves two rows (revisions 1 and 2).

Tags `@t37`, `@t37-T6`. Written test-first on 2026-12-09: fails at the first positive control, the missing Manual review card or the `404` review routes.

Ticket 52 (2026-12-10): E2E-37-14 also allows the customer-messages read path (`/api/staff/orders/{orderId}/customer-messages`) as an Order id segment.
