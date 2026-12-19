# `GuestPasswordRegenerationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordRegenerationIT.java)

Ticket 45 I1 (C1 to C9) on real PostgreSQL with Orders placed over HTTP. Passwords, notes and verifiers are compared, never printed.

- **Verified (C1).** Moderator and Admin each regenerate: the password is shown once, the old password and every earlier tracking cookie stop working, the new one works, and one audit row is written.
- **Not verified (C2).** Only the audit row is written; the Order and its password are unchanged.
- **Replay (C3).** The same command id answers `replayed: true` without a password and writes nothing; a new command id rotates again.
- **Races (C4, C5).** Two different commands at one version make one password and one `409 STALE_UPDATE`; the same command twice at once makes one password and one replay; a credential reset after the staff read leaves both outcomes stale.
- **Isolation (C6).** A sibling guest Order with the same mobile and the target's other data are untouched.
- **Refusals (C7).** Account, unknown and malformed Orders are `404`; a command id belongs to one Order, actor and outcome (`409 ID_CONFLICT`); malformed bodies are `400` and write nothing.
- **Projection and logs (C8).** The detail carries `guestAccess.credentialVersion`; no answer or log holds the secrets.
- **Migration (C9).** The full changelog creates the table with its checks; an upgrade from `044` keeps every row and adds only the empty audit table.

Ticket 32: the 044 upgrade compares rows as `to_jsonb(r) - 'guest_email'`, and "only one new table" became the explicit set `guest_password_regenerations`, `store_settings`, `guest_password_emails` (032 follows 045 in the file). Ticket 37 adds `order_reviews` to that set (its changeset follows them).

Ticket 37 (V4): `rows()` also drops `contents_revision`, which changeset 037 adds as 1.

## Ticket 54

The C9 upgrade case expects changeset `054-environment-identity` to add `environment_identity` to the new-table set (empty until an application start claims it).

## Ticket 40

The C9 upgrade case expects changeset `040-dispatch` (after 054) to add `order_assignments` to the new-table set, and `rows()` also drops its nullable `orders` columns `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at` (null after the upgrade).

Ticket 41: the upgrade snapshot reads `order_status_changes` without `note`.

Ticket 42 (W17): the exact new-table list gains `cod_collections`.

Ticket 39: the `orders` row comparison also removes `revision_number` (changeset 039 adds it as 1). The set of tables new after the upgrade adds `order_revision_lines` and `order_revisions`.

Ticket 39: the upgrade check also expects Ticket 38's `cancellation_cutoff_changes` table in the list of new tables (it was missing from the list), next to `order_revisions` and `order_revision_lines`.

Ticket 35 (W21): the upgrade snapshot reads each row as `(to_jsonb(r) - 'refund_request_id')::text`, since changeset `035-refund-requests` adds that `outbox_events` column, and the upgrade asserts no `outbox_events` row has a `refund_request_id` (the new column is NULL on every existing intent). The list of tables added since the stopping point gains `refund_requests`. Ticket 35 and 38 merge: it also gains `cancellation_cutoff_changes` (changeset `038-cancel-policy`, which follows 042 and precedes 035); `dev` had not listed it.

Ticket 36 W20: the exact list of tables new after migration gains `refunds` (changeset 036).

Merge of Ticket 39 into Ticket 36 (2026-12-14): the new-table list holds both `order_revision_lines`, `order_revisions` and `refunds`.

Ticket 43 (test-first): the inventory of new tables adds `cancellation_request_notes` and `cancellation_requests` (after `cancellation_cutoff_changes`); merged with Ticket 36 the list holds `refunds` and both cancellation tables.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.

Ticket 49 (test-first): the inventory of new tables adds `most_sold_products` and `most_sold_runs` (changeset `049-most-sold`; they sort between `guest_password_regenerations` and `order_assignments`).
