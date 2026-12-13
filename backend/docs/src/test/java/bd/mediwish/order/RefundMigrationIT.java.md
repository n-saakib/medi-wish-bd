# `RefundMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/RefundMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundMigrationIT.java)

Ticket 35 IT-35-08 (tag `migration`, written test-first): changeset `035-refund-requests` installs after `042-cod-collections` with a no-op rerun; the upgrade backfills one pending `COLLECTION_EXCESS` request per active collection above the payable total and changes no earlier row; every `refund_requests` CHECK, index and foreign key and the outbox type, refund link and uniqueness changes are probed by name; the money-table list is exactly `cod_collections` and `refund_requests`.

PostgreSQL reports the first failing CHECK in name order, so the `source` probe drops `customer_reason`, the `state` probe sets the decision columns, and the `WITHDRAWN`-with-reason probe is a `COLLECTION_EXCESS` row, each failing only its named constraint.
