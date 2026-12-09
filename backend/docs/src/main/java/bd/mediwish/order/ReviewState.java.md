# `ReviewState.java`

Source: [`src/main/java/bd/mediwish/order/ReviewState.java`](../../../../../../../src/main/java/bd/mediwish/order/ReviewState.java)

Ticket 37 public enum of an Order's manual-review state: `NOT_REQUIRED`, `PENDING`, `APPROVED`, `REJECTED`. It is derived, never stored (D2).

- `of(flagged, rejected, approvedCurrent)` (package-private): `NOT_REQUIRED` when no snapshot line has `require_validation`; otherwise `REJECTED` when a rejection exists, `APPROVED` when an approval exists for the current `orders.contents_revision`, else `PENDING`. A catalog flag change never changes it, because the flag is read from the line snapshot.
- `permitsDispatch()` (public): true only for `NOT_REQUIRED` and `APPROVED`. This is the review part of the gate that Tickets 39 (revisions) and 40 (dispatch) will read; other blockers are theirs.

Used by `StaffOrderRepository` (queue items and command inputs) and `StaffOrderViews` (detail). Covered by `ReviewStateTest` (U-B1).
