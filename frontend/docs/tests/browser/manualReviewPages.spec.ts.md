# `tests/browser/manualReviewPages.spec.ts`

Source: [`../../../tests/browser/manualReviewPages.spec.ts`](../../../tests/browser/manualReviewPages.spec.ts)

Ticket 37 T5 page specs in Chrome and Edge against the jar, PostgreSQL and the built Next server.

- **E2E-37-01** (`@cross-25-37`, `@cross-34-37`, `@cross-33-37`): a Customer checks out a flagged Product in the browser; a Moderator opens **Orders** → **Review**, finds the row on the page the API reports, sees "Review pending" and the Manual review card beside **Confirm order**, approves in the dialog ("Order approved.", the card gone, an "Approved" History line). After a reload the approval persists, the Order has left the Review tab, stays under Placed, and **Confirm order** still works with the approval kept. The Customer sees "Confirmed" with no reviewer or review state; `recordPage` on both contexts: the Customer's calls, URLs and console never hold the Moderator's username, and the Moderator's page sent one approve, answered `200`. One approval row at revision 1; no approval notice.
- **E2E-37-02** (`@cross-30-37`, `@cross-26-37`, `@cross-08-37`, `@cross-44-37`): an Admin rejects a guest Order with a reason; after a reload "Cancelled" and "Rejected", History in order (Rejected, the reason, Cancelled), no card, no Confirm, payment unchanged with no refund wording; All and the guest-order search show Cancelled. The guest's tracking shows "Cancelled" without the reason or "not approved", also after a reload, and no other Tracking Number or the Admin's username. Exactly one new capture: the English rejection SMS with the reason verbatim to the delivery mobile; no email.
- **E2E-37-03** (`@cross-34-37`): in a freshly opened dialog each (no alert before the press), an empty, blank or 501-character reason shows the field error with focus on the field and sends no request (the field does not truncate); after a reload the Order is still pending; a valid reason rejects it once.
- **E2E-37-04** (`@cross-25-37`, `@cross-34-37`): flagged and mixed Orders are in the Review tab, a plain Order is not (Not needed under Placed, no chip, no card); the mixed Order has one card, only the flagged line marked and no per-line control; no file input on staff or Customer pages (the Customer's session lands on `/account` before **My orders** opens); the Customer sees no review text; placement wrote no review row.

Tags `@t37`, `@t37-T5`. Written test-first on 2026-12-09: fails at the first positive control, the missing **Review** tab.

Ticket 42 (2026-12-10, e2e plan section 12): E2E-37-02 checks the Payment summary's chip "COD · not collected" (`paymentChip`) instead of the old disclosure text.
