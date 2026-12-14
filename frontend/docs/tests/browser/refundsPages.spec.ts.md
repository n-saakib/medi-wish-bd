# `tests/browser/refundsPages.spec.ts`

Source: [`../../../tests/browser/refundsPages.spec.ts`](../../../tests/browser/refundsPages.spec.ts)

Ticket 35 E2E-35-01 to 05 and 16 ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T5`, plus the cross-story tags of each case.

A Customer asks and a Moderator approves part of it from the Refunds tab (01); a guest asks, an Admin rejects with a reason and the guest asks again (02); an uncollected Order shows no refund controls and an empty or over-long reason sends nothing (03); recording excess opens a pending request (04); voiding a mistaken excess withdraws it (05); a rejection that opens the excess request shows the earlier-rejection line (16).

Written test-first on 2026-12-13; not yet run against a server.

Code review round 4: E2E-35-01's polite status must read "Refund request sent.".

Ticket 36 (2026-12-14): the approved step asserts **Record refund sent** is present and "Mark as refunded" absent; the pending step asserts no record control.
