# `CodCollectionRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionRegressionIT.java)

Ticket 42 IT-42-04 (tags `integration`, `regression`; cross-25/26/37/41): R1 and K7. Delivered, every Ticket 41 outcome and the staff failed attempt write no `cod_collections` row and leave `payment.state` `NOT_COLLECTED`; repeated, replayed and corrected records never raise the collected total above one active amount; the database refuses a second active row (`uk_cod_collections_active`) and a reused Order version (`uk_cod_collections_version`, `23505`) by direct SQL; a record and a void write no outbox row, no notice, no refund, obligation or payment-attempt table (matched by those names only) and change no catalog, stock, snapshot or total; `cod_collections` is the only money table.

Implementation note: `noOutcomeWritesACollection` closes the assignee (`CLOSURE_REQUESTED`) before the staff failed attempt, which Ticket 41 OD3 allows only for an ineligible assignee (the test-first version expected `200` for an eligible one and got `409`).

Ticket 39 IT-39-04h (`@cross-39-42`, test first): `collectionUsesRevisedPayable` revises an Order, delivers it, and checks `payment.payable` is the revised payable; recording `original_total` without a note is `400` and writes nothing; recording the revised payable without a note is `200` with `excess` `0.00` and one active row.

Ticket 35 (W21): test e now expects the record above the total to open a `COLLECTION_EXCESS` request that the void withdraws (`COLLECTION_EXCESS WITHDRAWN 4.00`), and a later record at the total opens none and sends nothing; the table-name check excludes only obligation and payment-attempt tables. Test f's money tables are exactly `cod_collections` and `refund_requests`.

Ticket 36 W20: the exact money-table list is now `cod_collections`, `refund_requests`, `refunds`.
