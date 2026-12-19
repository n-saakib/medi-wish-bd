# `RefundMigrationIT.java`

Source: [`src/test/java/bd/mediwish/order/RefundMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundMigrationIT.java)

Ticket 35 IT-35-08 (tag `migration`, written test-first): changeset `035-refund-requests` installs after `042-cod-collections` with a no-op rerun; the upgrade backfills one pending `COLLECTION_EXCESS` request per active collection above the payable total and changes no earlier row; every `refund_requests` CHECK, index and foreign key and the outbox type, refund link and uniqueness changes are probed by name; the money-table list is exactly `cod_collections` and `refund_requests`.

PostgreSQL reports the first failing CHECK in name order, so the `source` probe drops `customer_reason`, the `state` probe sets the decision columns, and the `WITHDRAWN`-with-reason probe is a `COLLECTION_EXCESS` row, each failing only its named constraint.

Merge with Ticket 39 (2026-12-14): changeset `039-order-revisions` now follows 035, so the empty-schema test expects the last three changesets as 039, 035, 038, and the earlier-rows snapshot compares `orders` without `revision_number`, which the full-changelog upgrade adds.

Merge with Ticket 38 (2026-12-13): changeset 035 now follows `038-cancel-policy` (`PREVIOUS`), and the outbox probes also check that `ORDER_CANCELLED` is accepted and stays unique per Order under the recreated `uk_outbox_events_order`.

Ticket 36 W20: on the full changelog 036 is applied last after 035 and 038, the money tables are `cod_collections`, `refund_requests`, `refunds`, and the rebuilt `uk_outbox_events_order` predicate lists `REFUND_COMPLETED`.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the empty-schema test reads the newest four changesets, 036, 039, 035, 038 (036 runs after 039).

Ticket 43 (test-first): the changelog tail is the newest five changesets (`LIMIT 5`, descending): `043-cancellation-requests`, `036-refund-records`, `039-order-revisions`, `035-refund-requests` and `038-cancel-policy` (`PREVIOUS`).

Ticket 46: the snapshot of `users` before and after the full-changelog upgrade ignores only the new `closure_requested_at` column (changeset 046, null), `users` is still compared row for row and no other comparison is weakened. The changelog tail is now the newest six changesets (`LIMIT 6`, descending), starting with `046-account-closure-requested-at`.

Ticket 47 change: the users-row snapshot comparison also subtracts `closed_at` (added by `047-account-closed`, null for every upgraded row), exactly as it subtracts `closure_requested_at`; nothing else in the case changes.

Ticket 47 and 49 changelog-tail pin: the newest eight changesets (`LIMIT 8`, descending), starting with `049-most-sold`, then `047-account-closed`, then `046-account-closure-requested-at`.
