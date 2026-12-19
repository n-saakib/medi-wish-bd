# `RefundRecordMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/RefundRecordMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundRecordMigrationIT.java)

Ticket 36 IT-36-07 (written test-first): changeset `036-refund-records` installs directly after `035-refund-requests` on an empty schema with a no-op rerun; as an upgrade over a populated 035 database (requests of every state and source, collections, an outbox row of every type) it keeps every earlier row, adds no Refund and no backfill (R = 0); every CHECK, index and foreign key of the new table and of the rebuilt state, decision, type, refund and Order-index constraints is probed by name with one violating statement and one accepted control; the money-table list is pinned exactly here.

Merge with Ticket 39 (2026-12-14): 036 now runs last, directly after `039-order-revisions` (itself after 035). The empty-schema test expects the newest three changesets as 036, 039, 035; the upgrade test stops before 036 by id and asserts that the preceding changeset is 039, so the populated database holds 035 and 039.

Merge with Ticket 43 (2026-12-14): `043-cancellation-requests` now follows 036, so the empty-schema test expects the newest four changesets as 043, 036, 039, 035. The upgrade test still stops before 036, so 043 is not yet applied there.

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened. The changelog tail is now the newest five changesets (`LIMIT 5`, descending), starting with `046-account-closure-requested-at`.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.

Ticket 47 and 49 changelog-tail pin: the newest seven changesets (`LIMIT 7`, descending), starting with `049-most-sold`, then `047-account-closed`, then `046-account-closure-requested-at`.
