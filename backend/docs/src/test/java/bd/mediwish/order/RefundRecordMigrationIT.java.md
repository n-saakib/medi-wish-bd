# `RefundRecordMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/RefundRecordMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundRecordMigrationIT.java)

Ticket 36 IT-36-07 (written test-first): changeset `036-refund-records` installs directly after `035-refund-requests` on an empty schema with a no-op rerun; as an upgrade over a populated 035 database (requests of every state and source, collections, an outbox row of every type) it keeps every earlier row, adds no Refund and no backfill (R = 0); every CHECK, index and foreign key of the new table and of the rebuilt state, decision, type, refund and Order-index constraints is probed by name with one violating statement and one accepted control; the money-table list is pinned exactly here.
