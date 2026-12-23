# `OrderMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/OrderMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/OrderMigrationIT.java)

## Purpose

What the database refuses for Orders and the records under them, on one migrated run-owned schema without an application. Tags: `integration`, `regression`, `migration`. Each refusal is checked by SQLState and constraint name; every test creates its own rows and a refused row has exactly one fault.

- **Orders and lines:** fields, money, guest or account owner, unique keys and their scope, column defaults, versions, Delivery person and dispatch snapshot by status.
- **Status changes:** the whole 8 x 8 transition table, note and by-Customer rules, version, foreign keys.
- **Outbox and deliveries:** each event type with its once-per-Order, repeatable or once-per-refund-request rule; delivery key, channel, state shape, outcomes and follow-up.
- **Reviews, assignments, revisions and cancellations:** every CHECK, unique key and foreign key, including the cutoff and its change record.
- **Indexes:** columns, condition and uniqueness of the Order, outbox, delivery and cutoff change indexes.
- **Deleting a User** keeps every record that named them, with only that column empty.

Upgrades that keep existing Order rows are in [`ChangelogMigrationIT`](../migration/ChangelogMigrationIT.java.md); legacy notification intents are in [`ApplicationUpgradeMigrationIT`](../catalog/ApplicationUpgradeMigrationIT.java.md).

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=OrderMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 10/10 passed on cluster 55433. Also carries the constraint cases of the former Order confirmation, manual review, dispatch, delivery outcome, cancellation, cancellation request, Order revision, Guest Order credential, Guest Order search, notification failure and order notification migration tests.
