# `db.changelog-master.yaml`

Source: [`src/main/resources/db/changelog/db.changelog-master.yaml`](../../../../../../src/main/resources/db/changelog/db.changelog-master.yaml)

## Purpose and reasoning

This is the Liquibase changelog entry point configured by `application.yaml`. Its initial changeset records the application baseline, the original registration table is retained as applied history, changeset `004-shared-users-and-roles` migrates it to the shared User table with persisted role assignments, and one unique case-insensitive expression index now both enforces unique optional email and serves the email lookup. Changeset 006's exact-match index remains in history and is removed by the later forward-only cleanup. Starting with tagged changesets gives later stories a stable migration history and lets tests prove that restart does not reapply it.

Before the first release, changesets 002, 010, 012 and 019 were rewritten and 018 was deleted to remove the deferred one-time-code and staff authenticator schema (user decision). Databases migrated with the earlier versions fail Liquibase checksum validation and must be recreated; from the first release on, history is append-only again.

## Changesets

| Element | Behavior and use case |
| --- | --- |
| `id: 001-foundation` | Stable identifier for the initial baseline changeset. Once applied, do not edit it; append a new changeset for schema changes. |
| `author: medi-wish` | Identifies the owning application in Liquibase history. |
| `tagDatabase: application-baseline` | Tags the database at the foundation boundary for diagnostics and future rollback/release workflows. |
| `id: 002-customers` | Creates durable Customer identity data with unique username/mobile constraints, password verifier storage, optional email and creation timestamp. Its original database defaults remain unchanged for Liquibase checksum stability. |
| `id: 003-customer-java-owned-values` | Removes the `id` and `created_at` database defaults after the original changeset, leaving the Java constructor as the single application write-path owner without editing an applied changeset. |
| `id: 004-shared-users-and-roles` | Renames the applied identity table to `users`, creates the `user_roles` assignment table with a foreign key and composite primary key, and backfills existing rows with the `CUSTOMER` role. |
| `id: 005-user-password-sessions` | Adds durable session families and one-use refresh generations with UUID keys, `TIMESTAMPTZ` lifecycle fields, a lowercase SHA-256 digest bounded to `VARCHAR(64)`, family/user and session/generation uniqueness/index boundaries, and cascading foreign keys. |
| `id: 006-user-email-lookup` | Historically adds a non-unique B-tree index on `users.email`. Duplicate email remains allowed; the later 008 cleanup removes this index after sign-in adopted case-insensitive lookup. |
| `id: 007-user-email-case-insensitive-lookup` | Adds a non-unique B-tree expression index on `upper(users.email)` for case-insensitive email sign-in. It preserves all stored email values and does not introduce email uniqueness. |
| `id: 008-drop-unused-exact-email-index` | Drops the unused `idx_users_email` index without rewriting applied changesets; the expression index remains to support the case-insensitive lookup. |
| `id: 009-unique-user-email` | Its `sqlCheck` precondition counts non-null emails that repeat ignoring case and expects none. On a match it halts (`onFail: HALT`) with a message that names the rule but no address, and changes nothing; the operator resolves the duplicates and reruns it. Otherwise it drops `idx_users_email_upper` and, through `createIndex` with a `computed` column, creates the unique `uk_users_email_upper` on `upper(email)`, which allows any number of NULL emails. |
| `id: 010-staff-bootstrap-and-audit` | First-Admin provisioning and security audit (Ticket 06). Creates `staff_bootstrap` (`SMALLINT` key with `ck_staff_bootstrap_singleton` `CHECK (id = 1)`, `super_admin_user_id` FK `ON DELETE SET NULL`) and `security_audit_events` (no free-text column, subject FK `ON DELETE SET NULL`, `idx_security_audit_events_subject` on `(subject_user_id, occurred_at)`). |
| `id: 011-staff-role-changes` | One role per User (`user_roles.user_id` primary key) with deferred `user_role_required` triggers, `users.roles_version` and the `user_role_changes` audit table (Ticket 08). |
| `id: 012-user-profile` | Adds nullable `users.full_name` and `users.date_of_birth`, non-null `profile_version` default 0, and non-null `account_state` default `ACTIVE` with `ck_users_account_state` allowing `ACTIVE` or `CLOSURE_REQUESTED`. Existing Users retain empty optional profile fields and start active at version zero. |
| `id: 013-catalog` | Category, Product and Product-history tables with exact `NUMERIC(9,2)` amounts, kind and pricing checks and restrictive foreign keys (Ticket 14). |
| `id: 013-catalog-finite-money` | Upper bounds on nullable Product prices, so only finite 0.01–9999999.99 amounts are stored (Ticket 14). |
| `id: 014-role-required-search-path` | Pins `user_role_required()` to the schema it was migrated into (Ticket 08 fix forward). |
| `id: 019-current-password-attempt-limits` | Creates `current_password_attempt_limits`: `user_id` primary key with a cascading User FK, `window_started_at` and `attempts` with `ck_current_password_attempt_limits_attempts` `CHECK (attempts >= 1)`. One row per User counts wrong current passwords on email or mobile changes. |
| `id: 020-admin-profile-access` | Creates metadata-only Admin profile access events with nullable actor/subject references using ON DELETE SET NULL so audit rows survive User deletion, bounded view/search row shapes and result counts, and supporting time indexes. Existing tables and applied history remain unchanged. |
| `id: 021-catalog-imports` | Creates `catalog_imports` (Ticket 21): client UUID primary key, lowercase SHA-256 file hash checked by `ck_catalog_imports_sha256`, time, nullable actor User FK with ON DELETE SET NULL, request id and created/updated/unchanged/price-cells-ignored counts bounded 0–1000 by `ck_catalog_imports_counts`. The partial unique index `uk_catalog_imports_creating_file` on `file_sha256` where `created_count > 0` refuses importing the same creating file twice. Additive; existing tables and applied history are unchanged. |
| `id: 022-catalog-import-derived-cells` | Adds `catalog_imports.derived_cells_ignored INTEGER NOT NULL DEFAULT 0` with `ck_catalog_imports_derived_cells` (0–1000), the number of rows whose derived export cells differed from today's values (Ticket 22.01). Existing import rows read 0, so their replays report no derived cells; no other column or row changes. `ChangelogMigrationIT` proves that an applied import from `021-catalog-imports` is unchanged apart from the new 0, and `CatalogMigrationIT` both constraint bounds. |

Liquibase owns schema evolution while Hibernate is configured only to validate. User generates its UUID identifier and creation timestamp in the Java constructor; changeset `003-customer-java-owned-values` removes the original defaults without changing an applied changeset's checksum, and `004-shared-users-and-roles` preserves existing identities while moving them to the shared User vocabulary. The changelog is applied in the configured schema, including the unique schema created by the integration harness.

The Ticket 03 session tables retain consumed refresh generations through family expiry so replay can be distinguished from an unknown token; cleanup is intentionally deferred. The raw refresh value is never a schema field.

The nullable email column is unique ignoring case since changeset 009 (Ticket 03.03 D1), so email sign-in matches at most one User through the same `upper(email)` index. No migration normalizes stored email values.

Changeset 010 changes no existing row; no password, username or contact is an audit schema field.

Changeset 012 adds an explicit optimistic edit version. The new User defaults preserve existing accounts without rewriting their identity data.

Changeset `013-catalog` appends category, Product and Product-history tables with UUID keys. A case-insensitive category-name unique index and explicit CHECK constraints enforce Product kind, positive exact `NUMERIC(9,2)` amounts, medicine/equipment field shape and active-implies-priced. Category and history foreign keys restrict deletion; staff actor references become NULL if their User is removed. Category/name and recent-history indexes support bounded staff reads. No inventory schema is introduced.

## Verification

`HealthIT` checks that the changelog is applied, and `EnvironmentIsolationIT` that an application restart applies no changeset again and keeps the existing rows. `StaffRoleMigrationIT` upgrades legacy rows and `ChangelogMigrationIT` proves that duplicate legacy emails halt 009 with the rows unchanged; `RegistrationIT` and `SignInIT` exercise the unique index. `DependencyCompatibilityIT` repeats the migration and restart check with the optional integrations enabled.

Changeset `011-staff-role-changes` first halts on unknown role values. It retains each User's highest role and fills CUSTOMER for roleless legacy rows, replaces the composite role primary key with user_id alone and checks the four names. Deferred constraint triggers on User insertion/id change and role deletion/user-id change ensure every committed User has a role, while allowing transactional delete/insert replacement and cascading User deletion. The trigger's error names only user_role_required. It adds roles_version default zero and the bounded old/new-role audit table with nullable actor/target foreign keys ON DELETE SET NULL, unequal valid-role checks and a target/time descending index. Conversion leaves sessions, bootstrap and existing audit untouched. StaffRoleMigrationIT exercises real upgrade fixtures, halt safety and commit-time constraints; StaffRoleIT changes roles through Hibernate's collection replacement under those constraints.
`ChangelogMigrationIT` verifies the Ticket 11 defaults on existing Users and `StaffRoleMigrationIT` the account-state check. `UserProfileIT` and `ConcurrentProfileIT` exercise the version and duplicate-contact boundaries against PostgreSQL.

Appended `013-catalog-finite-money` preserves applied `013-catalog` history and adds upper bounds to nullable Product prices. Combined with the original positive checks, these guards permit finite `0.01`–`9999999.99` values and reject PostgreSQL numeric NaN; null remains permitted for unpriced Products. Keeping the lower-bound constraints preserves specific zero/negative refusal diagnostics. `CatalogMigrationIT` verified NaN refusals, the maximum finite positive control and unchanged pre-catalog User/session snapshots in the 2026-10-07 guarded gate; final cumulative verification remains pending.

Changeset `014-role-required-search-path` fixes 011 forward. The `user_role_required()` function names `users` and `user_roles` without a schema, so it resolved them through the writing session's search path: an operator session without the application's schema failed with `relation "users" does not exist`, or checked same-named tables in another schema. A `DO` block runs `ALTER FUNCTION <current_schema>.user_role_required() SET search_path = <current_schema>, pg_temp`, using the schema Liquibase migrates into, so the check always reads its own tables and temporary tables cannot shadow them. The function body and triggers are unchanged. `StaffRoleMigrationIT` writes from a `pg_catalog`-only session with schema-qualified SQL: a roleless User and deleting the only role are still refused with the `every User needs a role` check violation, and a delete-then-insert role replacement commits.

## Ticket 15 image storage

Append-only Liquibase schema history. Changeset015 adds metadata-only product_images and retired_product_image_ids, with canonical object ownership, PNG/JPEG, 3 MiB, 4096 dimensions, SHA-256 and alt constraints. Deferred unique positions0–7 enforce an eight-image cap. Existing changesets stay unchanged. Forward fixes use a new changeset; backout removes namespace objects before dropping metadata tables.
Changeset 016-discounts adds discounts and immutable discount_changes audit snapshots plus candidate/date/history indexes. Exactly-one target/value, finite amount, whole 1-99 percent, valid dates and restrictive Product/Category references are checked in PostgreSQL. Existing Product rows and columns remain unchanged. Recovery uses a new forward-fix changeset, never edits applied 016; a reviewed rollback drops discount_changes then discounts only after confirming no consumer references either table. `ChangelogMigrationIT` rehearses empty-schema creation and upgrade with existing Product rows preserved.
Changeset 017-saved-addresses adds owner-scoped saved addresses and owner/time-only successful-change rows, named composite/log keys, cascading User foreign keys, bounded field checks, one-default partial uniqueness and owner/order and owner/time indexes. No cap or allowance values enter schema constraints and no table references saved_addresses.

## Ticket 13 access metadata (020)

Appends admin_profile_access_events for successful Admin profile views/searches. It records only UUID identities, time, kind/data-group/filter-kind enums, result count and request correlation; no contact or search text. Nullable actor/subject foreign keys use ON DELETE SET NULL and each has a supporting time index. Checks bound view/search row shapes and count 0–50.

The existing migration history is unchanged. The schema is additive and forward-only: a prior jar remains compatible; fixes use another changeset rather than deleting audit evidence. AdminProfileIT proves startup/Hibernate mapping and committed rows; `ChangelogMigrationIT` covers fresh install and upgrade, `StaffRoleMigrationIT` the constraints and foreign keys.

## Ticket 19 search extension (021)

`021-search-trigram-extension` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm` behind a changeset precondition `sqlCheck` (`SELECT count(*) FROM pg_extension WHERE extname = 'pg_trgm'` expected `0`, `onFail: MARK_RAN`). Where a DBA (or the one-time test-cluster setup) already installed the extension, the changeset is recorded as `MARK_RAN` instead of failing. No table, column, index or row changes. The migrating role needs `CREATE` on the database to install the trusted extension, or a DBA installs it first; its functions must be on the application role's search path. `SearchMigrationIT` proves `MARK_RAN`, the upgrade from `020` without schema or row changes and idempotence.

## Ticket 20 catalog version (022)

`022-catalog-version` creates `catalog_version` (`id SMALLINT` primary key with `ck_catalog_version_singleton CHECK (id = 1)`, `generation UUID NOT NULL DEFAULT gen_random_uuid()`, `version BIGINT NOT NULL` with `ck_catalog_version_non_negative CHECK (version >= 0)`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`) and seeds the one row `(1, gen_random_uuid(), 0)`. No grant and no rollback block, like the other changesets. Existing tables are unchanged. A later data changeset that changes `products`, `product_categories`, `discounts` or `product_images` must also bump the version (`UPDATE catalog_version SET version = version + 1, updated_at = now() WHERE id = 1`). `CatalogVersionMigrationIT` proves the empty and upgrade paths and the constraints.

## Ticket 24 account cart (023)

`023-account-cart` (raw SQL, after `022-catalog-version`) creates:

- `cart_lines`: `user_id UUID`, `product_id UUID`, `quantity INTEGER`, `position INTEGER`, `seen_price NUMERIC(9,2)` (nullable; the same type as `products.selling_price`), `created_at` and `updated_at TIMESTAMPTZ`; primary key `pk_cart_lines (user_id, product_id)`, `fk_cart_lines_user` to `users`, `fk_cart_lines_product` to `products`, `ck_cart_lines_quantity CHECK (quantity BETWEEN 1 AND 99)`, `ck_cart_lines_seen_price CHECK (seen_price IS NULL OR seen_price > 0)` and `uk_cart_lines_position UNIQUE (user_id, position)`.
- `cart_merges`: `user_id UUID`, `merge_id UUID`, `outcome JSONB` (Product ids and reasons only), `applied_at TIMESTAMPTZ`; primary key `pk_cart_merges (user_id, merge_id)` and `fk_cart_merges_user`.

All columns except `seen_price` are `NOT NULL`. The 50-line limit is enforced by the service under the User lock (a row-count CHECK is not possible). No catalog table changes, so the catalog version is not bumped. `ChangelogMigrationIT` proves the empty and upgrade paths and a no-op rerun, `CatalogMigrationIT` the constraints.

## Ticket 07 account recovery (024)

`024-account-recovery` creates `account_recovery_checks`: one row per Admin identity check, which while `code_hash` is set is also the Customer's live recovery code. Columns: `id` UUID primary key, `command_id` (`uq_account_recovery_checks_command`), `occurred_at`, nullable `actor_user_id` and `target_user_id` (`ON DELETE SET NULL`, so history outlives deleted Users), `method` (`VIDEO_CALL`/`IN_PERSON`), `outcome` (`VERIFIED`/`NOT_VERIFIED`), `request_id`, `code_hash CHAR(64)` (lowercase SHA-256 hex), `code_expires_at`, `wrong_codes SMALLINT` 0–5 and `completed_at`. Checks forbid self-recovery, keep `NOT_VERIFIED` rows code-free, require a `VERIFIED` expiry after `occurred_at`, and require a completed row to have no hash. The partial unique index `uq_account_recovery_checks_live_code` on `target_user_id WHERE code_hash IS NOT NULL` allows one live code per Customer; `ix_account_recovery_checks_target (target_user_id, occurred_at DESC)` serves the 20-row history. No plaintext code, contact or password is stored. Additive and forward-only; earlier tables are unchanged. `ChangelogMigrationIT` proves the fresh and upgrade paths, `StaffRoleMigrationIT` every constraint and the `SET NULL` foreign keys.

## Ticket 25 orders (025)

`025-orders` (raw SQL, after `024-account-recovery`) creates three forward-only tables; earlier tables are unchanged and the catalog version is not bumped.

- `orders`: `id` UUID primary key; `tracking_number` (`ck_orders_tracking` = `MW-XXXX-XXXX` Crockford, `uk_orders_tracking`); `status` (`PLACED` only); `payment_method` (`COD` only); owner as exactly one of `customer_user_id` (FK `users`) or `guest_binding_hash CHAR(64)` plus `guest_password_verifier` starting `$argon2id$` (`ck_orders_actor`); `placement_id` and `request_fingerprint CHAR(64)`; the copied address (`recipient_name`, `mobile` 11 digits, `address_line`, `city`, non-blank); `items_total > 0`, `saving_total >= 0`, `delivery_fee >= 0`, `original_total = items_total + delivery_fee` (`ck_orders_total`); `priced_on`; `placed_at`. Partial unique indexes `uk_orders_account_placement (customer_user_id, placement_id)` and `uk_orders_guest_placement (guest_binding_hash, placement_id)` make each placement identity hold at most one Order.
- `order_lines`: primary key `(order_id, line_number 1..50)`, FK `orders`, `uk_order_lines_item (order_id, item_type, item_id)`; the item reference (`PRODUCT` only, no FK to `products`), name, generic name, sale unit, `require_validation`, `quantity 1..99`, `selling_price > 0`, `mrp`, `unit_price > 0`, `unit_saving >= 0` with `unit_price + unit_saving = selling_price`, the Discount columns all null or all set, and `line_total = unit_price * quantity`.
- `outbox_events`: `id` primary key, `event_type` (`ORDER_PLACED` only), `order_id` FK `orders`, `created_at`, `uk_outbox_events_order (order_id, event_type)`.

No raw binding cookie value or plain guest password is stored. `ChangelogMigrationIT` proves the empty and upgrade paths and a no-op rerun, `OrderMigrationIT` every constraint.

## Ticket 26 notification deliveries (026)

`026-notification-deliveries` (raw SQL, after `025-orders`) creates one forward-only table; `outbox_events` rows stay immutable and every delivery state lives here.

- `notification_deliveries`: `id` UUID primary key; `outbox_event_id` FK `outbox_events`; `channel` (`SMS`/`EMAIL`); `dedupe_key CHAR(20)` Crockford (`ck_notification_deliveries_key`, `uk_notification_deliveries_key`); `state` (`PENDING`, `SENDING`, `SENT`, `FAILED`, `UNKNOWN`); `attempts SMALLINT >= 0`; `next_attempt_at`, `claimed_until`; `outcome` (the six codes or null); `created_at`, `updated_at`. `uk_notification_deliveries_event_channel (outbox_event_id, channel)` allows one delivery per event and channel.
- `ck_notification_deliveries_shape` ties columns to state: `PENDING` has a due time and no lease; `SENDING` a lease, no due time and at least one attempt; `SENT` no outcome; `FAILED` an outcome; `UNKNOWN` only `PROVIDER_UNKNOWN` or `INTERRUPTED`; terminal states have neither due time nor lease.
- Partial indexes `ix_notification_deliveries_due (next_attempt_at) WHERE state = 'PENDING'` and `ix_notification_deliveries_lease (claimed_until) WHERE state = 'SENDING'` serve the claim and lease recovery.

No recipient, message text or rendered payload is stored. `ChangelogMigrationIT` proves the empty path, `ApplicationUpgradeMigrationIT` the upgrade and `OrderMigrationIT` the constraints.

## Ticket 30 guest credential version (027)

`027-guest-order-credential-version` (raw SQL, after `026`) adds `orders.guest_credential_version INTEGER NOT NULL DEFAULT 1` with `ck_orders_guest_credential_version CHECK (guest_credential_version >= 1)`. Existing Orders get `1`. A guest access token carries the version and the read requires it, so a future regeneration (Ticket 45) revokes derived access by incrementing it. No index: lookups use `uk_orders_tracking`, reads the primary key. `ChangelogMigrationIT` proves the upgrade and a no-op rerun.

## Ticket 34 Order confirmation (034)

`034-order-confirmation` (raw SQL, after `027-guest-order-credential-version`) changes `orders` and `outbox_events` in place and adds one forward-only table. Existing rows are kept; every existing Order gets `version = 0`.

- `orders`: new `version BIGINT NOT NULL DEFAULT 0` (`ck_orders_version >= 0`), the optimistic version a staff confirm must carry; `ck_orders_status` widened to `PLACED`, `CONFIRMED`; index `ix_orders_status_placed (status, placed_at, id)` serves both filtered queue tabs in either direction.
- `outbox_events`: `ck_outbox_events_type` widened to `ORDER_PLACED`, `ORDER_CONFIRMED`; the existing `uk_outbox_events_order (order_id, event_type)` makes at most one confirmation intent per Order a database fact.
- `order_status_changes`: one audit row per transition. `id` UUID primary key; `order_id` FK `orders`; `from_status`, `to_status` (`ck_order_status_changes_transition`: only `PLACED` to `CONFIRMED`; later tickets widen it); `order_version` (the version after the change, `> 0`, `uk_order_status_changes_version (order_id, order_version)`); `actor_user_id` FK `users` `ON DELETE SET NULL`; `occurred_at`; `request_id VARCHAR(64)`. No note or reason column.

`ChangelogMigrationIT` proves the empty and upgrade paths and a no-op rerun, `OrderMigrationIT` every constraint.

## Ticket 44 guest Order lookup (044)

`044-guest-order-lookup` (raw SQL, after `034-order-confirmation`) adds one partial index, `ix_orders_guest_mobile ON orders (mobile, placed_at, id) WHERE customer_user_id IS NULL`, so a mobile-filtered guest page is index-ordered as guest Orders grow. No column or constraint changes and no row is touched; the Tracking Number filter uses `uk_orders_tracking`. `ChangelogMigrationIT` proves the empty and upgrade paths, `OrderMigrationIT` the index.

## Ticket 45 guest password regeneration (045)

`045-guest-password-regeneration` (raw SQL, after `044-guest-order-lookup`) creates `guest_password_regenerations`, one audit row per recorded command: `id` UUID primary key (the command id); `order_id` FK `orders`; `actor_user_id` FK `users` `ON DELETE SET NULL`; `methods` (`ck_guest_password_regenerations_methods`: one to four of `ADDRESS`, `CALLBACK`, `OTHER`, `PRODUCTS`, comma separated); `outcome` (`VERIFIED`, `NOT_VERIFIED`); `note` (500 characters, not blank); `expected_version >= 1`; `credential_version` (nullable); `occurred_at`; `request_id`. `ck_guest_password_regenerations_version` ties the two versions: `VERIFIED` needs a non-null expected + 1 (a bare equality would let a `NULL` pass, since a CHECK accepts unknown), `NOT_VERIFIED` is `NULL`. `uk_guest_password_regenerations_version (order_id, credential_version)` allows one verified command per resulting version (NULLs repeat); `ix_guest_password_regenerations_order (order_id, occurred_at)`. No password, verifier or hash column. No existing row or column changes. `GuestPasswordRegenerationIT` proves the empty path, the 044 upgrade and each constraint.

## Ticket 32 guest password email (032)

`032-guest-password-email` (raw SQL, after `045-guest-password-regeneration` in the file) creates single-row `store_settings` (`id SMALLINT` primary key, `ck_store_settings_singleton` `id = 1`; `guest_password_email_enabled BOOLEAN NOT NULL DEFAULT FALSE`; `updated_at`; `updated_by` FK `users` `ON DELETE SET NULL`), seeded with its one row; adds nullable `orders.guest_email VARCHAR(254)` with `ck_orders_guest_email` (account Orders keep it null); and creates `guest_password_emails` (`id` UUID primary key, the command id; `order_id` FK `orders`; `credential_version`; `message_id CHAR(20)` unique; `state` in `SENDING`, `SENT`, `FAILED`, `UNKNOWN`; `requested_at`; `completed_at`, null exactly while `SENDING`; `request_id`; index `ix_guest_password_emails_order`). No recipient, subject, body, password or hash column. Existing rows are kept, with `guest_email` null. `GuestPasswordEmailIT` C8 proves the empty and upgrade paths and each constraint.

Ticket 37 adds changeset `037-manual-order-review`: `orders.contents_revision INTEGER NOT NULL DEFAULT 1` (`ck_orders_contents_revision`), `ck_orders_status` admits `CANCELLED`, `ck_order_status_changes_transition` admits `PLACED|CONFIRMED -> CANCELLED`, `ck_outbox_events_type` admits `ORDER_REJECTED`, and the table `order_reviews` (`ck_order_reviews_decision`, `_revision`, `_version`, `_reason`, `uk_order_reviews_version`, partial unique `uk_order_reviews_approval` per revision and `uk_order_reviews_rejection` per Order; actor FK `ON DELETE SET NULL`). Additive; rollback is a forward fix.

## Ticket 54 environment identity (054)

`054-environment-identity` (raw SQL, appended after `037-manual-order-review`) creates the empty table `environment_identity` (`id SMALLINT` primary key with `CHECK (id = 1)`, so at most one row; `environment TEXT NOT NULL` with `CHECK (environment IN ('production', 'testing'))`; `claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()`). The identity is not a Liquibase parameter or precondition, so the checksum does not depend on it and a direct changelog run leaves the table empty. Only [`DatabaseEnvironmentClaim`](../../../java/bd/mediwish/environment/DatabaseEnvironmentClaim.java.md) writes the row, on a schema's first start after this changeset; a pre-054 schema is claimed by its first post-upgrade start. Never re-stamp the row by hand. Proven by `ApplicationUpgradeMigrationIT` (a pre-054 schema claimed on its first start) and `ChangelogMigrationIT` (constraints). Additive; rollback is a forward fix.

Ticket 40, changeset `040-dispatch` (appended after `054-environment-identity`):

- `orders` gains `delivery_person_user_id` (FK to `users`), `dispatched_contents_revision` and `dispatched_at`; `ck_orders_status` adds `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`; `ck_orders_assignee` requires an assignee while Ready or Out (a Cancelled Order may keep one); `ck_orders_dispatch` requires both dispatched columns exactly when Out, with the revision between 1 and `contents_revision`.
- Partial index `ix_orders_delivery_person (delivery_person_user_id, status, placed_at, id)` for Ready and Out.
- `ck_order_status_changes_transition` adds `CONFIRMED -> READY_FOR_DELIVERY`, `READY_FOR_DELIVERY -> OUT_FOR_DELIVERY` and `READY_FOR_DELIVERY -> CANCELLED`; `ck_outbox_events_type` adds `ORDER_OUT_FOR_DELIVERY`.
- New table `order_assignments` (Order; delivery person and actor `ON DELETE SET NULL`; `order_version > 0`, time, request id, unique per Order and version).

Changeset `041-delivery-outcomes` (Ticket 41, after `040-dispatch`): widens `ck_orders_status`, `ck_orders_assignee` and `ck_orders_dispatch` to `FAILED_DELIVERY`, `DELIVERED`, `RETURNED` (assignee and dispatched snapshot required); adds `order_status_changes.note VARCHAR(500)` with `ck_order_status_changes_note` (required exactly for `FAILED_DELIVERY`, never blank); widens `ck_order_status_changes_transition` to Ticket 40's six pairs plus Out→Delivered, Out→Failed, Failed→Out, Failed→Returned; widens `ck_outbox_events_type`; replaces the `uk_outbox_events_order` constraint by a partial unique index excluding `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`, and adds `ix_outbox_events_order (order_id)`. Covered by `ChangelogMigrationIT` and `OrderMigrationIT`.

Ticket 52, changeset `052-notification-follow-up` (appended after `041-delivery-outcomes`):

- `notification_deliveries` gains nullable `followed_up_at` (`TIMESTAMPTZ`) and `followed_up_by` (`UUID REFERENCES users(id) ON DELETE SET NULL`), and `ck_notification_deliveries_follow_up` (`followed_up_by IS NULL OR followed_up_at IS NOT NULL`: a who implies a when; a deleted actor leaves the time). Existing rows upgrade with both null. No index is added; no check ties the columns to the state, so the worker's `RECORD` can still move an acknowledged `UNKNOWN` row to `SENT`.

Changeset `042-cod-collections` (Ticket 42, appended after `052-notification-follow-up`; the changelog then ends `041-delivery-outcomes`, `052-notification-follow-up`, `042-cod-collections`, `038-cancel-policy`): new table `cod_collections` (Order FK; `amount NUMERIC(13,2) > 0`; `collected_at`; optional `note VARCHAR(500)`, never blank; `order_version > 0`, unique per Order as `uk_cod_collections_version`; recorder `actor_user_id` and `voided_by_user_id` `ON DELETE SET NULL`; `recorded_at` with `collected_at <= recorded_at`; `request_id`; void columns `voided_at`, `void_reason VARCHAR(500)` and `void_order_version`, all set together with a non-blank reason and a later version, and no voider without `voided_at`). The partial unique index `uk_cod_collections_active (order_id) WHERE voided_at IS NULL` allows at most one active collection per Order and serves the Cash to record `NOT EXISTS` probe. The Order's status, money and stock columns are untouched; rows are never deleted (a correction voids and re-records). Additive; rollback is a forward fix. Covered by `RefundMigrationIT` and `ChangelogMigrationIT`.

Ticket 38 changeset `038-cancel-policy` (appended last, after `042-cod-collections`; 042 rewrites no constraint that 038 replaces): `store_settings.cancellation_cutoff` (default `READY_FOR_DELIVERY`, three-value check); the `cancellation_cutoff_changes` audit table with its newest-first index; `order_status_changes.by_customer` with `ck_order_status_changes_by_customer`; the note check now allows a note on `CANCELLED` and forbids one on a customer entry; the outbox type check adds `ORDER_CANCELLED`. Details in [db-architecture](../../../../../db-architecture.md#ticket-38-cancellation-cutoff).

Changeset `035-refund-requests` (Ticket 35, appended after Ticket 38's `038-cancel-policy`; Ticket 39's `039-order-revisions` follows it):

- New table `refund_requests`: Order FK; `source` `CUSTOMER` or `COLLECTION_EXCESS`; `state` `PENDING_REVIEW`, `APPROVED`, `REJECTED` or `WITHDRAWN`; `requested_amount NUMERIC(13,2) > 0`; `customer_reason VARCHAR(500)` (present, non-blank, exactly for `CUSTOMER`); `requested_at`; `order_version > 0`; `request_id`; decision columns `approved_amount` (> 0, exactly when `APPROVED`), `decision_reason` (non-blank, exactly when approved or rejected), `decided_by_user_id` (`ON DELETE SET NULL`), `decided_at` and `decided_order_version` (set together, exactly when no longer pending, after `order_version`); only an excess request can be `WITHDRAWN`.
- `uk_refund_requests_open (order_id) WHERE state IN ('PENDING_REVIEW','APPROVED')`: at most one open request per Order. `ix_refund_requests_order (order_id, order_version)` and the partial `ix_refund_requests_pending (requested_at, order_id)` serve the detail and the Refunds tab.
- `outbox_events.refund_request_id` (nullable FK); `ck_outbox_events_type` lists eleven types (038's `ORDER_CANCELLED` kept; merge of 2026-12-13; Ticket 39's `039-order-revisions` then adds `ORDER_REVISED`, twelve); `ck_outbox_events_refund` requires the link exactly for the three `REFUND_*` types; `uk_outbox_events_order` also excludes them (so `ORDER_CANCELLED` stays unique per Order), and `uk_outbox_events_refund (refund_request_id, event_type)` allows one intent of each type per request.
- Backfill: each active collection above its Order's original total opens one pending excess request at the collection's version (no outbox row).

Additive; rollback is a forward fix. Covered by `RefundMigrationIT`.

Ticket 39 changeset `039-order-revisions` (appended after `035-refund-requests`; Ticket 36's `036-refund-records` follows it, so the changelog now ends `042-cod-collections`, `038-cancel-policy`, `035-refund-requests`, `039-order-revisions`, `036-refund-records`; `splitStatements: true`):

- `orders.revision_number INTEGER NOT NULL DEFAULT 1` with `ck_orders_revision_number` (1 to 21); existing Orders upgrade as 1.
- `order_revisions` (one row per revision: number 2 to 21, the `order_version` it produced, the four money columns, the agreement `note` 1 to 500, the actor, time and request id), unique per Order by number and by version.
- `order_revision_lines` (the full line snapshot of each revision: previous and new quantity, `line_total`), keyed by Order, revision and line, referencing both its revision and the stored `order_lines` row.
- `ck_outbox_events_type` widened with `ORDER_REVISED`, so it lists twelve types with Ticket 35's three `REFUND_*` kept; `uk_outbox_events_order` is recreated as a partial unique index that also excludes `ORDER_REVISED` (beside `ORDER_OUT_FOR_DELIVERY`, `ORDER_DELIVERY_FAILED` and the three `REFUND_*` types), so an Order may hold many revision notices.

Covered by `ChangelogMigrationIT` and `OrderMigrationIT`.

Ticket 36: changeset `036-refund-records` (appended last, after `039-order-revisions`, because development databases may already hold 039; `splitStatements: true`). It rebuilds `ck_refund_requests_state` (adds `COMPLETED`) and `ck_refund_requests_decision` (the decision columns are required for `APPROVED` and `COMPLETED`, so an approval stays on a completed request), adds `ix_refund_requests_approved (decided_at, order_id) WHERE state = 'APPROVED'` for the Refunds to send queue, and creates the insert-only `refunds` table: `id`, `order_id`, `refund_request_id` (unique, `uk_refunds_request`), `amount` (`ck_refunds_amount`, scale 2), `refunded_on` (DATE, the money date), `reference` (`ck_refunds_reference`, 1 to 100 units), `note` (`ck_refunds_note`, null or 1 to 500), `recorded_by_user_id` (`ON DELETE SET NULL`), `recorded_at`, `order_version` (`ck_refunds_version`) and `request_id`; plus `ix_refunds_order`. It rebuilds `ck_outbox_events_type` (thirteen types: Ticket 39's `ORDER_REVISED` kept, `REFUND_COMPLETED` added), `ck_outbox_events_refund` (the link is required exactly for the four `REFUND_*` types) and `uk_outbox_events_order` (also excludes `ORDER_REVISED` and `REFUND_COMPLETED`). No backfill: R = 0 for every existing Order. Additive; rollback is a forward fix. Covered by `RefundMigrationIT` and `ChangelogMigrationIT`.

Ticket 43 changeset `043-cancellation-requests` (appended last, after `036-refund-records`; `splitStatements: true`; the changelog now ends `042-cod-collections`, `038-cancel-policy`, `035-refund-requests`, `039-order-revisions`, `036-refund-records`, `043-cancellation-requests`):

- `cancellation_requests`: at most one row per Order (`uk_cancellation_requests_order`, FK to `orders`). Columns: `reason` (`CUSTOMER_REQUEST` or `STORE_CAUSED`, `ck`), `note` (1 to 500 after `btrim`, `ck`), `order_version` (the version the request produced, positive), `actor_user_id` (FK to `users`, `ON DELETE SET NULL`), `requested_at` and `request_id`. Insert-only: no column records an outcome, because the outcome is derived from the Order's status.
- `cancellation_request_notes`: coordination notes, FK `order_id` to `cancellation_requests(order_id)`, unique per `(order_id, order_version)`, `note` 1 to 500 after `btrim`, `noted_at`, `actor_user_id` (`ON DELETE SET NULL`) and `request_id`. The cap of 20 notes per request is an application rule, not a constraint.
- `ck_order_status_changes_transition` is dropped and re-added widened by `OUT_FOR_DELIVERY` to `RETURNED` only (staff Returned from Out when a request exists); the Ticket 41 list is otherwise unchanged.
- No `orders`, money, line, review, assignment or `outbox_events` column or type changes, and no backfill.

Additive; rollback is a forward fix. Covered by `ChangelogMigrationIT` and `OrderMigrationIT`.

Ticket 46 changeset `046-account-closure-requested-at` (appended last, after `043-cancellation-requests`; `splitStatements: true`):

- `users.closure_requested_at TIMESTAMPTZ`, nullable: when Account Closure was requested. No backfill and no new table.
- `ck_users_closure_requested`: `closure_requested_at IS NULL OR account_state <> 'ACTIVE'`, so a request time on an `ACTIVE` account is impossible. The reverse is allowed (a closing account set by SQL has a null time), so older fixtures stay valid.
- `ck_users_account_state` and changeset `012-user-profile` are untouched.

Additive; rollback is a forward fix. Covered by `ChangelogMigrationIT` (rows kept through the change set) and `StaffRoleMigrationIT` (constraints).

Ticket 47 changeset `047-account-closed` (appended last, after `046-account-closure-requested-at`; `splitStatements: true`):

- `ck_users_account_state` is dropped and re-added with `ACTIVE`, `CLOSURE_REQUESTED` and `CLOSED` (changesets `012-user-profile` and `046-...` are not edited).
- `users.closed_at TIMESTAMPTZ`, nullable, with `ck_users_closed_at`: `(account_state = 'CLOSED') = (closed_at IS NOT NULL)`.
- `users.mobile` becomes nullable; `ck_users_mobile_present` allows a null mobile only for `CLOSED`. The unique mobile and `upper(email)` indexes ignore nulls, so a closed account frees both contacts.
- `ck_users_closed_profile`: a `CLOSED` row has null mobile, email, full name and date of birth and `password_hash = '!closed'`. It does not pin the username, because an account with staff history keeps it; `UserTest` and the retention IT prove that rule.
- `ix_users_closing`: partial index on `users (id) WHERE account_state = 'CLOSURE_REQUESTED'`, for the sweep's keyset page.
- No data change: accounts already `CLOSURE_REQUESTED` are completed at runtime by `ClosureSweep` with the same code. Rollback is a forward fix; re-adding `NOT NULL` on `mobile` would first need the closed rows handled.

Covered by `ApplicationUpgradeMigrationIT` (the first closure pass after the upgrade) and `ChangelogMigrationIT` (existing rows).

## Ticket 49 Most Sold (049)

Changeset `049-most-sold` (appended last, after `047-account-closed`; `splitStatements: true`) adds two tables and changes no existing data:

- `most_sold_runs`: a singleton run record. `id SMALLINT PRIMARY KEY` with `ck_most_sold_runs_singleton CHECK (id = 1)`; `business_date DATE`, `window_start`, `window_end` and `computed_at` (`TIMESTAMPTZ`), all null until the first run. `ck_most_sold_runs_complete` requires all four null or all four set, and `ck_most_sold_runs_window` requires `window_start < window_end`. The changeset inserts row 1 with the four columns null (never calculated).
- `most_sold_products`: the stored ranking. `product_id UUID PRIMARY KEY` and `units BIGINT NOT NULL` with `ck_most_sold_products_units CHECK (units > 0)`. No foreign key (as `order_lines.item_id` has none); readers join `products`.

No extra index: the placed-time range uses the existing `ix_orders_status_placed (status, placed_at, id)` and the job runs once a night. Rollback is a forward fix; the ranking is derived and rebuilt every night. Covered by `ApplicationUpgradeMigrationIT` (upgrade and first run) and `ChangelogMigrationIT`.
