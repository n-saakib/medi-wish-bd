# `OrderNotificationMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java)

Ticket 26 IT-26-07 (tags `integration`, `migration`) for changeset `026-notification-deliveries`. 4 tests:

- the full changelog installs on an empty schema and a rerun is a no-op;
- an upgrade from `025` keeps every row and delivers each legacy intent once;
- every named constraint and index holds: channel, key shape, attempts, outcome and per-state shape CHECKs (SQLSTATE `23514` with the constraint name), the unique keys and the partial `due`/`lease` indexes. CHECKs run in name order, so the shape CHECK is dropped before the state probe; that probe uses `'DONE'`, which fits `VARCHAR(8)` and so reaches the CHECK instead of failing with `22001`;
- an unsupported event type is never fanned out and stays `QUEUED`.

Ticket 30: the full upgrade now also applies `027`, so row snapshots compare every column except `guest_credential_version` (`to_jsonb(r) - 'guest_credential_version'`), and the upgrade asserts both existing Orders read version `1`.
