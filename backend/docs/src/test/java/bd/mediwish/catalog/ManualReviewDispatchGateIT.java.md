# `ManualReviewDispatchGateIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewDispatchGateIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewDispatchGateIT.java)

Ticket 37 IT-37-02 (I1; tags `integration`, `contract`, `regression`; C2, C4, C5). The gate is read as Tickets 39 and 40 will read it: `ReviewState.valueOf(detail.review).permitsDispatch()` (`ManualReviewTestApi.dispatchEligible`).

- **Missing approval.** A confirmed, unreviewed flagged Order is blocked (`PENDING`).
- **Approved current revision.** An approval opens the gate; its entry and row carry `contentsRevision` 1 and the Order's version right after the approval.
- **Stale approval (C5).** After `setContentsRevision(…, 2)` (test-only SQL stand-in for Ticket 39) the Order reads `PENDING`, is back in the Review queue and keeps the revision-1 entry; an approve with the pre-seed version is `409`, with the current one `200`, and a second row has revision 2.
- **Rejected and not required.** A rejection blocks for good (approve after it is `409`); a plain Order is never blocked by review.
- Not exercisable here: an unflagged-line change (Ticket 39) and a late payment (release 1 is COD only).
