# `OrderNotificationMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationMigrationIT.java)

Ticket 26 IT-26-07 (tags `integration`, `migration`) for changeset `026-notification-deliveries`. 4 tests:

- the full changelog installs on an empty schema and a rerun is a no-op;
- an upgrade from `025` keeps every row and delivers each legacy intent once. The full migrate also applies Ticket 34's `034`, so rows are compared as `(to_jsonb(r) - 'guest_credential_version' - 'version')::text` (the keys exist only on `orders`) and every upgraded Order is asserted at `version = 0`;
- every named constraint and index holds: channel, key shape, attempts, outcome and per-state shape CHECKs (SQLSTATE `23514` with the constraint name), the unique keys and the partial `due`/`lease` indexes. CHECKs run in name order, so the shape CHECK is dropped before the state probe; that probe uses `'DONE'`, which fits `VARCHAR(8)` and so reaches the CHECK instead of failing with `22001`;
- an unsupported event type is never fanned out and stays `QUEUED`.

Ticket 30: the full upgrade now also applies `027`, in the same row comparison (above), and the upgrade asserts both existing Orders read version `1`.

Ticket 32: `rows` also subtracts `guest_email`, which changeset 032 adds as null.

Ticket 37 (V4): `rows()` also drops `contents_revision`, which changeset 037 adds as 1.

Ticket 40 (IT-40-08): `rows()` also drops `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`, which changeset 040 adds as null.

Ticket 52: `052-notification-follow-up` adds a second foreign key on `notification_deliveries` (`followed_up_by` to `users`), so the `NO ACTION` check selects the key that references `outbox_events`.

Ticket 39: the `orders` row comparison also removes `revision_number` (changeset 039 adds it as 1).

Ticket 35 (W21): `outbox_events` stays payload-free; its column list is the previous one plus `refund_request_id uuid` only. The snapshot strips that column and the upgrade asserts it is NULL on every existing row.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
