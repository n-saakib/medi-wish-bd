# `ManualReviewRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewRegressionIT.java)

Ticket 37 IT-37-04 (R1; tags `integration`, `regression`; C12, C6). The snapshot line, not the catalog, decides review:

- **Flag off.** Turning `requireValidation` off leaves a pending Order `PENDING` (gate closed, no row, snapshot line still flagged) and a rejected one `REJECTED`/`CANCELLED`; a new Order of the Product is `NOT_REQUIRED` (positive control).
- **Flag toggled after approval.** The approval stays at revision 1 with one row; the gate stays open.
- **Flag on (owner OQ7).** A placed plain Order stays `NOT_REQUIRED`, out of the Review queue, with its lines unchanged; a new Order of the Product is `PENDING`.
- **Rejection keeps money (C6).** The money fingerprint (Order row without status/version/revision, lines, money-table counts) is unchanged; no refund, collection or payment table exists in release 1; payment stays `COD`/`NOT_COLLECTED`.

Ticket 42 (W17): the money tables are exactly `cod_collections` and the payment is the full uncollected object.

Ticket 35 (W21): the money tables are exactly `cod_collections` and `refund_requests`; release 1 still has no payment table.

Ticket 36 W20: the exact money-table list gains `refunds`; a rejection still writes no row in any of the three.
