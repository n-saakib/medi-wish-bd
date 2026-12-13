# `tests/browser/staffOrdersPages.spec.ts`

Source: [`../../../tests/browser/staffOrdersPages.spec.ts`](../../../tests/browser/staffOrdersPages.spec.ts)

Ticket 34 T5 page specs against the real jar, PostgreSQL and the built Next server. Each test names its own Orders and finds them through the API before comparing the page (`showRow` against `findInQueue`).

- **E2E-34-01** (`@cross-25-34`, `@cross-33-34`): K checks out in the browser; Moderator M (second context) follows **Orders**, opens the row, checks the queue row, lines, totals, recipient and placement history, confirms in the dialog, reloads and switches tabs. Database: `CONFIRMED`, one `PLACED → CONFIRMED` audit row by M, one `ORDER_PLACED` and one `ORDER_CONFIRMED`, accepted values unchanged. K's list and details show "Confirmed" with no staff username in any response, DOM text or URL.
- **E2E-34-02** (`@cross-08-34`, `@cross-26-34`): after the placement deliveries are `SENT` and a capture baseline, an Admin and the Moderator open guest Order G at version 0; the Admin confirms and the Moderator's confirm answers `409 STALE_UPDATE`, reloads and shows the stale alert. Account Order H is confirmed by both through the API in parallel: one `200`, one `409`. One audit row each, no event for G, exactly one confirmation email to K for H (email only), no password form in captures, tables or the API log.
- **E2E-34-03** (`@cross-25-34`): Placed paging (size 20, oldest first, no overlap, pager focus, last page), the Confirmed and All tabs, a reload back to Placed page 0, only `status`/`page` query keys and no query in page URLs.
- **E2E-34-05** (`@cross-14-34`, `@cross-25-34`): a flagged account Order shows "Review pending" and "Requires review", a plain guest Order "Not needed"; the payment disclosure reads "COD · not collected" (Ticket 42 chip); no later-ticket controls (since Ticket 37 the pending review shows Approve and Reject order, owned by E2E-37-01, so the check leaves out review and approve buttons); both confirm with the review still pending; a catalog rename and reprice leaves the accepted lines unchanged.

Tags: `@t34`, `@t34-T5` plus the cross tags above. Written test-first on 2026-12-08: each test fails at its first positive control (`/staff` has no **Orders** link; the routes answer `404`).

Ticket 40 (2026-12-09): E2E-34-05's later-ticket control check also leaves out **Mark ready for delivery** and **Change delivery person** (owned by E2E-40-01 and E2E-40-04).

Ticket 42 (2026-12-10, e2e plan section 12): E2E-34-05 checks the detail's `payment` with `expectPayment` (the widened C4 object, nothing collected) instead of the two-key `toEqual`, and the Payment summary's chip "COD · not collected" (`paymentChip`) instead of the old "Cash on Delivery · not collected" text; it is red until the backend serves the widened `payment` and the chip.
Ticket 38 (2026-12-13): it also leaves out the staff support **Cancel order** (owned by E2E-38-04).
