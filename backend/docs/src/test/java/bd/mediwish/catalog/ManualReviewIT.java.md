# `ManualReviewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewIT.java)

Ticket 37 IT-37-01 (tags `integration`, `contract`; C1–C4, C6, C11, C14, C15), Orders placed over HTTP through `ManualReviewTestApi`:

- **Derivation (C2).** Flagged and mixed Orders read `PENDING` with `reviews: []` and no `order_reviews` row; a plain Order reads `NOT_REQUIRED`; queue item and detail agree.
- **Review queue (C1).** `?review=PENDING` lists undecided flagged `PLACED` and `CONFIRMED` Orders oldest first and omits plain ones; the Order is still under `?status=PLACED`; `review` with `status`, another value or repeated is `400`.
- **Approve (C3).** `200` with `APPROVED`, version + 1 and one `reviews` entry (revision 1, actor, null reason); one row with the current `contents_revision` and a request id; money fingerprint, outbox and status history unchanged; the Order leaves the Review queue.
- **Reject (C6).** A padded reason is stored stripped; `CANCELLED`/`REJECTED`, one `PLACED → CANCELLED` row by the actor, one `ORDER_REJECTED` outbox row, all three at one instant (D8); money unchanged; the guest `current` read shows `CANCELLED`. A `CONFIRMED` Order is rejected with `CONFIRMED → CANCELLED`.
- **Customer projections (C14).** Account detail and guest `current` keep their key sets, read `CANCELLED` and hold no reason, "not approved" or review key.
- **Exclusions and refusals (C15, C4, C11).** Line-level keys, `note` and multipart uploads are refused (`400`/`415`) with nothing stored; only the catalog image and import routes consume `multipart/form-data`. Plain or already decided Orders get `409 STALE_UPDATE` with nothing written; confirm and approval are independent, and a rejected Order cannot be confirmed.
