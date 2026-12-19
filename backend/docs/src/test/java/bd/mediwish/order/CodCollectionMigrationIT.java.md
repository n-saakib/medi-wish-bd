# `CodCollectionMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/CodCollectionMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/CodCollectionMigrationIT.java)

Ticket 42 IT-42-07 (tags `integration`, `migration`): the full changelog installs on an empty schema ending with `042-cod-collections` applied directly after `041-delivery-outcomes` (the last two `databasechangelog` rows by `orderexecuted`), and a rerun is a no-op; an upgrade from `041-delivery-outcomes` over Orders in every earlier status with status, assignment and outbox rows keeps every row and leaves `cod_collections` empty (no backfill of Delivered Orders). The columns, types and lengths are checked, and constraint probes by name: `ck_cod_collections_amount` (0 and negatives; `NUMERIC(13,2)` accepts `99999999999.99`, `100000000000.00` is `22003`), `ck_cod_collections_version`, `ck_cod_collections_note` (blank refused, 501 characters `22001`), `ck_cod_collections_time`, `ck_cod_collections_void` (half-set, void version not after the record version, blank reason, voider without a void), `uk_cod_collections_version` (the CHECK and UNIQUE constraint names are asserted as the exact set), the partial unique `uk_cod_collections_active`, the Order foreign key without cascade and the two user foreign keys `ON DELETE SET NULL` (deleting the actor and the voider keeps the row).

Implementation note: `deletingTheActorAndTheVoiderKeepsTheRowWithTheirColumnsNull` deletes the users directly (`user_roles` cascades). The test-first version deleted `user_roles` first, and the `user_role_required` trigger refused that.

Ticket 38 merge (2026-12-13): `038-cancel-policy` is appended after `042-cod-collections`, so the empty-schema check now requires 042 applied once and directly after `052-notification-follow-up` in `orderexecuted` order, not last; the upgrade snapshot reads `order_status_changes` without `by_customer`, which 038 adds as FALSE during the full update.

Ticket 39: the row snapshot compares each row as JSON without `revision_number` (changeset 039 adds it, and it runs after this changeset in a full migration), so the upgrade check still proves every existing row is unchanged.

Ticket 35 (W21): the upgrade snapshot reads each `outbox_events` row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent). After the 2026-12-13 merge the empty install also requires the last two executed changesets to be exactly `038-cancel-policy`, then `035-refund-requests`.

Ticket 36 W20: the last three applied changesets are 038, 035 and 036.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the last four applied changesets are 038, 035, 039 and 036.

Ticket 43 (test-first): the changelog tail is the last five applied changesets, `038-cancel-policy`, `035-refund-requests`, `039-order-revisions`, `036-refund-records`, `043-cancellation-requests`.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened. The changelog tail is now the newest six changesets, ending `046-account-closure-requested-at`.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.

Ticket 47 and 49 changelog-tail pin: the last eight applied changesets are `038-cancel-policy`, `035-refund-requests`, `039-order-revisions`, `036-refund-records`, `043-cancellation-requests`, `046-account-closure-requested-at`, `047-account-closed`, `049-most-sold`; 042 is still applied once, directly after `052-notification-follow-up`.
