# `RefundMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/RefundMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundMigrationIT.java)

## Purpose

The money tables `cod_collections`, `refund_requests` and `refunds`, on migrated run-owned schemas without an application. Tags: `integration`, `regression`, `migration`. Each refusal is checked by SQLState and constraint name and a refused row has exactly one fault.

- **Upgrade (before 035):** one pending `COLLECTION_EXCESS` request per active collection above the Order total, with its amount, version, request id and time; none for an exact, voided or short collection, and no notice.
- **Contract:** the money tables are exactly these three; their columns, CHECK and UNIQUE names, foreign keys with delete rules and indexes.
- **Refusals:** collection amounts, versions, notes, times and void shapes; refund request states, amounts, reasons, decisions (including a completed one) and the one open request per Order; Refund amounts, texts, versions, foreign keys and one Refund per request.
- **Deleting a User** keeps the collection, request and Refund, with only the User columns empty.

PostgreSQL reports the first failing CHECK in name order, so the `source` probe drops `customer_reason` and the `state` probe sets the decision columns, each failing only its named constraint.

Upgrades that keep existing money rows, and the outbox rules of the refund events, are in [`ChangelogMigrationIT`](../migration/ChangelogMigrationIT.java.md) and [`OrderMigrationIT`](OrderMigrationIT.java.md).

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=RefundMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 6/6 passed on cluster 55433. Also carries the cases of the former COD collection and Refund record migration tests.
