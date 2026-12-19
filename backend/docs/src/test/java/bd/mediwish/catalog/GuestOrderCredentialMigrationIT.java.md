# `GuestOrderCredentialMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderCredentialMigrationIT.java)

Ticket 30 IT-4 for changeset `027-guest-order-credential-version`: the full changelog adds `guest_credential_version INTEGER NOT NULL DEFAULT 1` with `ck_orders_guest_credential_version`, existing Orders read `1`, a guest row inserted without the column (an old build after the upgrade) reads `1` as the deployment-compatibility evidence, values below 1 are refused, and a rerun is a no-op. 2 tests. The unchanged-`orders` check (`orderColumns`) leaves out `guest_credential_version` and Ticket 34's `version` (changeset 034 runs after 027).

Ticket 32: `orderColumns` also subtracts `guest_email`, which changeset 032 adds as null.

Ticket 37 (V4): the `orders` snapshot also drops `contents_revision`, which changeset 037 adds as 1.

Ticket 40 (IT-40-08): the `orders` snapshot also drops `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`, which changeset 040 adds as null.

Ticket 39: the `orders` row comparison also removes `revision_number` (changeset 039 adds it as 1).

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent).

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.
