# `DeliveryOutcomeRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeRegressionIT.java)

Ticket 41 IT-41-04 (tags `integration`, `regression`; R1, AC4): a Delivered keeps the money fingerprint and `payment.state` `NOT_COLLECTED` with no collection notice; a Returned refunds nothing (no money table in release 1); the four paths of IT-41-02 leave the catalog fingerprint and every dispatched snapshot unchanged; a terminal Order is not reopened at the old or the current version; ready, assignment, approve and reject stay `409` on Out and Failed Orders and pickup on a Failed Order is `404`, with nothing written.

Ticket 42 (W17): delivering or returning writes no `cod_collections` row, and the money tables are exactly `cod_collections`.

Ticket 35 (W21): the money tables are exactly `cod_collections` and `refund_requests`, and Returned writes no `refund_requests` row.

Ticket 36 W20: the exact money-table list gains `refunds`.
