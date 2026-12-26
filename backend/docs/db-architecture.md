# Backend database architecture

This is the living database architecture map for the backend. It describes the
schema that is currently created by Liquibase and mapped by JPA; it is not a
design claim for tables that belong to later tickets.

**Last reviewed:** 2026-11-30<br/>
**Current scope:** Ticket 01 health baseline, Ticket 02 shared User
registration/RBAC foundation, Ticket 03 durable password sessions, Ticket 06
first-Admin bootstrap and security audit events, Ticket 08 single-role assignment and audit, Ticket 11 Customer profile with password-confirmed email and mobile changes (current-password attempt limits), Ticket 12 saved addresses, Ticket 14 catalog, Ticket 15 image metadata, Ticket 16 Discounts and Ticket 13 metadata audit for Admin profile reads.<br/>
**Removed before the first release:** staff MFA tables and session evidence columns, one-time account codes, email verification state, pending mobile changes and `users.mobile_verified`. Changesets 002, 010, 012 and 019 were rewritten and 018 deleted (user decision); databases migrated with the earlier versions must be recreated.<br/>

**Schema source of truth:** [`src/main/resources/db/changelog/db.changelog-master.yaml`](../src/main/resources/db/changelog/db.changelog-master.yaml)<br/>
**Runtime rule:** Liquibase owns schema changes; Hibernate runs with
`ddl-auto: validate` and must not create or alter tables. Unique
constraints, indexes and foreign keys are declared only in the changelog;
JPA entities map tables and columns without repeating them.

## Current entity-relationship diagram

```mermaid
erDiagram
    USERS ||--|| USER_ROLES : "has exactly one role"
    USERS ||--o{ USER_SESSIONS : "owns session families"
    USER_SESSIONS ||--o{ SESSION_REFRESH_TOKENS : "rotates generations"
    USERS |o--o| STAFF_BOOTSTRAP : "is the Super Admin"
    USERS |o--o{ SECURITY_AUDIT_EVENTS : "is the subject of"
    USERS |o--o{ ADMIN_PROFILE_ACCESS_EVENTS : "is the nullable actor"
    USERS |o--o{ ADMIN_PROFILE_ACCESS_EVENTS : "is the nullable subject"
    USERS ||--o| CURRENT_PASSWORD_ATTEMPT_LIMITS : "counts wrong current passwords"
    USERS |o--o{ ACCOUNT_RECOVERY_CHECKS : "is the nullable recovery actor"
    USERS |o--o{ ACCOUNT_RECOVERY_CHECKS : "is the nullable recovery target"

    CURRENT_PASSWORD_ATTEMPT_LIMITS {
        UUID user_id PK, FK "cascade delete"
        TIMESTAMPTZ window_started_at
        INT attempts "at least 1"
    }

    USERS {
        UUID id PK "Java-generated User identity"
        VARCHAR_50 username UK "trimmed, lowercase, immutable"
        VARCHAR_30 mobile UK "11 ASCII digits for new writes"
        VARCHAR_320 email "nullable; unique ignoring case"
        VARCHAR_100 full_name "nullable; normalized Customer display name"
        DATE date_of_birth "nullable; cannot be future in Dhaka"
        BIGINT profile_version "non-null; starts at 0"
        VARCHAR_24 account_state "ACTIVE or CLOSURE_REQUESTED"
        VARCHAR_255 password_hash "Argon2 verifier only"
        TIMESTAMPTZ created_at "Java-created Instant"
        BIGINT roles_version "increments on actual role change"
    }

    USER_ROLES {
        UUID user_id PK, FK "references users.id; cascade delete"
        VARCHAR_32 role "one of four role names"
    }

    USER_SESSIONS {
        UUID id PK "JWT sid and family identity"
        UUID user_id FK "cascade to User"
        TIMESTAMPTZ created_at
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ last_used_at
        TIMESTAMPTZ revoked_at
        VARCHAR_64 revoked_reason "RevocationReason code"
    }

    SESSION_REFRESH_TOKENS {
        UUID id PK
        UUID session_id FK
        BIGINT generation UK "unique within family"
        VARCHAR_64 token_hash UK "SHA-256 lowercase hex only"
        TIMESTAMPTZ issued_at
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ consumed_at
    }

    STAFF_BOOTSTRAP {
        SMALLINT id PK "always 1"
        UUID super_admin_user_id FK "set null when the User is deleted"
        TIMESTAMPTZ provisioned_at
    }

    USERS |o--o{ USER_ROLE_CHANGES : "is actor or target"
    USER_ROLE_CHANGES {
        UUID id PK
        TIMESTAMPTZ occurred_at
        UUID actor_user_id FK "nullable on deletion"
        UUID target_user_id FK "nullable on deletion"
        VARCHAR_32 old_role
        VARCHAR_32 new_role
        VARCHAR_64 request_id
    }

    SECURITY_AUDIT_EVENTS {
        UUID id PK
        TIMESTAMPTZ occurred_at
        VARCHAR_64 event_type "fixed event name"
        UUID subject_user_id FK "set null when the User is deleted"
        UUID session_id "no FK"
        VARCHAR_64 request_id "X-Request-ID"
    }
```

`USER_ROLES` has primary key `user_id`, a check for the four names and deferred required-role triggers: every committed User has exactly one role. The permission order is CUSTOMER < DELIVERY_PERSON < MODERATOR < ADMIN. The migration keeps the highest legacy role, fills CUSTOMER for roleless legacy accounts and leaves existing sessions, owner pointer and audit unchanged.

## Persistence and migration boundary

```mermaid
flowchart TB
    APP[Spring Boot application]
    LIQ[Liquibase changelog<br/>append-only migrations]
    JPA[Hibernate/JPA<br/>validate-only mapping]
    DB[(PostgreSQL 18<br/>configured schema)]
    META[(Liquibase metadata<br/>DATABASECHANGELOG<br/>DATABASECHANGELOGLOCK)]
    USERS[users]
    ROLES[user_roles]

    APP -->|startup| LIQ
    APP -->|startup validation| JPA
    LIQ -->|applies changesets| DB
    LIQ -->|records ids/checksums/locks| META
    JPA -->|validates mappings| DB
    DB --> USERS
    DB --> ROLES
    ROLES -->|FK user_id| USERS
```

The integration harness points the same migration pipeline at an isolated
PostgreSQL schema. It does not use a second schema model or an in-memory
substitute.

## Current tables and invariants

| Table | Ownership | Important columns and constraints | Meaning |
| --- | --- | --- | --- |
| `users` | `bd.mediwish.user.User` | `id` primary key; `username` unique and not null; `mobile` unique and not null; optional `email`, unique ignoring case through `uk_users_email_upper` on `upper(email)`; non-null `password_hash`; non-null `created_at`; `roles_version` default zero; optional `full_name` and `date_of_birth`; `profile_version` default zero; `account_state` default `ACTIVE`, checked by `ck_users_account_state` | Shared identity/profile and credential verifier for Customers and staff roles. |
| `current_password_attempt_limits` | `bd.mediwish.auth.CurrentPasswordAttemptLimit` | `user_id` primary key with a cascading User FK; non-null `window_started_at` and `attempts` with `ck_current_password_attempt_limits_attempts` (`attempts >= 1`) | Wrong current-password count per User for email or mobile changes; after five in the one-hour window further attempts are refused. A correct password deletes the row. |
| `user_roles` | `User.roles` via `@ElementCollection` | Primary key `user_id`; cascading User FK; role-name check; deferred exactly-one-role triggers | Role assignments used by Spring Security for current authorization. |
| `user_sessions` | `bd.mediwish.auth.UserSession` | UUID primary key; cascading `user_id` FK; non-null lifecycle timestamps; nullable revocation fields; user/revocation and expiry indexes | Durable refresh-session family whose revocation is checked before bearer authorization. |
| `user_session_refresh_tokens` | `bd.mediwish.auth.UserSessionRefreshToken` | UUID primary key; cascading session FK; unique token digest; unique `(session_id, generation)`; session/expiry index; nullable consumed timestamp | One row per refresh generation; consumed rows remain for replay detection. |
| `staff_bootstrap` | `bd.mediwish.auth.StaffBootstrap` | `SMALLINT` primary key with `ck_staff_bootstrap_singleton` (`id = 1`); nullable `super_admin_user_id` (`fk_staff_bootstrap_super_admin`, `ON DELETE SET NULL`); non-null `provisioned_at` | Permanent singleton claimed once by the first-Admin command; it names the Super Admin and is never reopened. |
| `security_audit_events` | `bd.mediwish.auth.SecurityAuditEvent` | UUID primary key; non-null `occurred_at` and `event_type`; nullable `subject_user_id` (`fk_security_audit_events_subject`, `ON DELETE SET NULL`), `session_id` (no FK) and `request_id`; `idx_security_audit_events_subject` on `(subject_user_id, occurred_at)` | Append-only record of first-Admin provisioning, email and mobile changes, wrong current passwords and Ticket 07 wrong recovery codes and completed recoveries. It has no free-text column. |
| `user_role_changes` | `bd.mediwish.auth.UserRoleChange` | UUID primary key; timestamp; nullable actor/target User foreign keys ON DELETE SET NULL; valid unequal old/new roles; nullable request id; target/time descending index | Atomic role-change evidence with no free-text or profile columns. |
| `admin_profile_access_events` | `bd.mediwish.admin.AdminProfileAccess` | UUID primary key, timestamp, nullable actor/subject User FKs with ON DELETE SET NULL; view/search row-shape checks, count 0–50 and actor/time plus subject/time indexes | Retained successful-read metadata without profile values or search text; no read/reporting or mutation API. |
| `account_recovery_checks` | `bd.mediwish.auth.AccountRecoveryCheck` | UUID primary key; unique `command_id`; nullable actor/target User FKs (`ON DELETE SET NULL`); `method`, `outcome` checks; `code_hash` CHAR(64) lowercase hex; `wrong_codes` 0–5; not-self, unverified-is-code-free, verified-has-expiry and completed-has-no-hash checks; partial unique `uq_account_recovery_checks_live_code` on `target_user_id WHERE code_hash IS NOT NULL`; `ix_account_recovery_checks_target` | Ticket 07: one row per Admin identity check; a `VERIFIED` row with a hash is the Customer's one live recovery code. Only the code's SHA-256 is stored. |
| `catalog_imports` | `bd.mediwish.catalog.CatalogImport` | Client UUID primary key; `file_sha256` CHAR(64) lowercase hex (`ck_catalog_imports_sha256`); `occurred_at`; nullable actor User FK ON DELETE SET NULL; nullable `request_id`; four counts 0–1000 (`ck_catalog_imports_counts`) and `derived_cells_ignored` 0–1000 (`ck_catalog_imports_derived_cells`, default 0); partial unique `uk_catalog_imports_creating_file` on `file_sha256` where `created_count > 0` | One row per applied catalog import (a replay reads it and inserts nothing); no file name, cell value or Product name. |
| `catalog_version` | `bd.mediwish.catalog.CatalogVersion` (JDBC, no entity) | `SMALLINT` primary key with `ck_catalog_version_singleton` (`id = 1`); `generation` UUID default `gen_random_uuid()`; `version` BIGINT with `ck_catalog_version_non_negative`; `updated_at` | One row: the committed catalog version and its generation, used in storefront cache keys. Every catalog command that writes a catalog row increments it in its own transaction. |
| `orders` | `bd.mediwish.order.OrderRepository`, `StaffOrderRepository`, `GuestOrderSearchRepository`, `GuestPasswordRepository` (native SQL, no entity) | UUID primary key; unique `tracking_number`; `PLACED`/`CONFIRMED`/`CANCELLED` (Ticket 37) and `COD` checks; `version >= 0` (Ticket 34); `contents_revision >= 1` (Ticket 37, default 1); `ix_orders_status_placed`; `ix_orders_guest_mobile` (Ticket 44); one owner (`ck_orders_actor`); partial unique placement indexes per account and per guest binding; copied address; `original_total = items_total + delivery_fee` | Ticket 25: one COD Order per placement identity, its snapshot immutable; Ticket 34 changes only `status` and `version`; a Ticket 37 rejection sets `status` to `CANCELLED` and bumps `version`, and an approval bumps only `version`. |
| `order_lines` | `OrderRepository` | Primary key `(order_id, line_number)`; unique `(order_id, item_type, item_id)`; quantity 1–99; unit, total and Discount checks | Ticket 25: the Product, price and Discount values copied at placement. |
| `outbox_events` | `OrderRepository`, `StaffOrderRepository` | UUID primary key; `ORDER_PLACED`, `ORDER_CONFIRMED` or `ORDER_REJECTED` (Ticket 37); Order FK; unique `(order_id, event_type)` | Ticket 25: one event row per placed Order, written in the same transaction; Ticket 34: one `ORDER_CONFIRMED` row per confirmed account Order with an email; Ticket 37: one `ORDER_REJECTED` row per rejected Order, written unconditionally in the rejection transaction; Ticket 26 delivers them and never changes them. |
| `order_status_changes` | `StaffOrderRepository` | UUID primary key; Order FK; `PLACED` to `CONFIRMED`, or `PLACED`/`CONFIRMED` to `CANCELLED` (Ticket 37); `order_version > 0`, unique `(order_id, order_version)`; nullable actor FK `ON DELETE SET NULL`; nullable `request_id` | Ticket 34: one audit row per fulfillment transition, no free text; Ticket 37 adds the rejection's cancellation. |
| `order_reviews` | `StaffOrderRepository`; `NotificationRepository` reads the rejection reason | UUID primary key; Order FK; nullable actor FK `ON DELETE SET NULL`; `APPROVED`/`REJECTED`; `contents_revision >= 1`; `order_version > 0`, unique `(order_id, order_version)`; reason (500) non-blank for `REJECTED` and `NULL` for `APPROVED`; partial unique approval per `(order_id, contents_revision)` and rejection per `order_id`; nullable `request_id` | Ticket 37: append-only manual review decisions; the rejection reason is sent to the customer and never logged. |
| `guest_password_regenerations` | `GuestPasswordRepository` | UUID primary key (the command id); Order FK; nullable actor FK `ON DELETE SET NULL`; methods, outcome, non-blank note (500); `expected_version >= 1`; `credential_version` expected + 1 for `VERIFIED`, `NULL` for `NOT_VERIFIED`; unique `(order_id, credential_version)`; `ix_guest_password_regenerations_order`; nullable `request_id` | Ticket 45: one audit row per recorded regeneration command; no password, verifier or hash. |
| `notification_deliveries` | `bd.mediwish.notification.NotificationRepository` (native SQL, no entity) | UUID primary key; FK `outbox_events`; unique `(outbox_event_id, channel)`; unique Crockford `dedupe_key`; state, outcome and shape checks; due and lease partial indexes | Ticket 26: delivery state per event and channel; no recipient or text stored. |
| `DATABASECHANGELOG` | Liquibase | Tool-managed applied-change records | Migration history and checksum protection; not application domain data. |
| `DATABASECHANGELOGLOCK` | Liquibase | Tool-managed migration lock | Prevents concurrent Liquibase updates; not application domain data. |

### Data and security rules

- `password_hash` contains only an Argon2 password verifier. Plaintext
  passwords and credentials are not database architecture fields and
  must not be logged or returned by an API.
- `username` is normalized by the shared `UserIdentifierNormalizer` before
  lookup and registration; JPA marks it non-updatable. New writes also follow
  the P12 username grammar. The same seam trims mobile values and lowercases
  optional email values for Ticket 03 candidate resolution.
- `email` is unique ignoring case (Ticket 03.03 D1), and any number of Users may
  have none, because PostgreSQL treats NULLs in a unique index as distinct. A
  taken email makes registration return `409 DUPLICATE_USER`.
- New registered and edited mobile values must contain exactly 11 ASCII digits;
  existing stored values are not rewritten. Country/E.164 normalization is not
  implemented.
- Customer profile edits update `full_name`, `email`, `mobile` and
  `date_of_birth` under a User row lock. `profile_version` increments for an
  effective edit and stale versions are rejected. Changing `email` or `mobile`
  first confirms the current password; a wrong attempt commits its
  `current_password_attempt_limits` count even though the request fails. The
  persisted account state is constrained to `ACTIVE` or `CLOSURE_REQUESTED`;
  closing accounts refuse profile writes. Ticket 11 adds no closure-request
  endpoint.
- Public registration cannot supply roles. The service constructs a User with
  `CUSTOMER`. Provisioning replaces it with `ADMIN` once. Admins
  replace permitted roles through RoleAssignmentService; only the Super Admin
  changes a role to or from Admin, and their own role is immutable.
- Refresh values are generated with at least 32 random bytes and only their
  lowercase SHA-256 hex digest is persisted. Rotation locks the generation and
  family in one transaction; raw values never appear in schema, JWT claims or
  ordinary responses.
- Revocation is monotonic: the first `revoked_at`/`revoked_reason` pair is
  kept. `revoked_reason` stores a `RevocationReason` code: `logout`,
  `refresh-replay`, `user-unavailable`, `staff-provisioned` (every
  session of the User the first-Admin command promotes), `role-changed`
  (every active session of a User whose role was actually replaced),
  `email-changed` or `mobile-changed` (every other session of a User whose
  email, or only mobile, changed; the submitting session stays active).
- Logout revokes all valid session families represented by duplicate refresh
  cookies in one transaction. A failure while revoking any family rolls back
  the entire operation rather than leaving a partial logout.
- Provisioning claims `staff_bootstrap` first, so a concurrent run waits on
  that row, and then locks the User. Profile changes lock the `users` row
  (`SELECT ... FOR UPDATE`) before the attempt-limit and session rows.
- `staff_bootstrap` is claimed with `INSERT ... ON CONFLICT DO NOTHING`; a
  refused provisioning rolls its transaction back. Deleting the Super Admin
  leaves the row with a `NULL` User, so bootstrap stays used.
- Audit events store only fixed event names, User and session IDs and the
  request ID, never passwords, contacts or usernames.
- The table rename from `customers` to `users` preserves the applied
  migration history; `customers` is not a current application table.

## Liquibase history

| Changeset | Current effect | Why it matters |
| --- | --- | --- |
| `001-foundation` | Adds the `application-baseline` database tag. | Establishes the migration baseline without domain tables. |
| `002-customers` | Originally creates `customers` with identity, contact and verifier columns plus uniqueness constraints. | Rewritten before the first release to drop the unused `mobile_verified` column. |
| `003-customer-java-owned-values` | Removes database defaults for `id` and `created_at`. | Java `User` now owns UUID and `Instant` creation while Liquibase remains append-only. |
| `004-shared-users-and-roles` | Renames `customers` to `users`, creates `user_roles`, adds the cascading foreign key and backfills `CUSTOMER` for existing rows. | Implements the shared User resource and role-based authorization boundary. |
| `005-user-password-sessions` | Creates session families and refresh generations with expiry, revocation, consumption, digest and locking-support indexes/constraints. | Implements the durable state boundary for Ticket 03 refresh rotation and immediate logout invalidation. |
| `006-user-email-lookup` | Historically adds a non-unique B-tree index on `users.email`. | The changeset remains in applied history; its unused exact-match index is removed by changeset 008. |
| `007-user-email-case-insensitive-lookup` | Adds a non-unique B-tree expression index on `upper(users.email)`. | Supports the bounded case-insensitive candidate query without changing stored email values or making email unique. |
| `008-drop-unused-exact-email-index` | Drops `idx_users_email`, introduced by 006. | Keeps only the index used by the current case-insensitive lookup while preserving append-only migration history. |
| `009-unique-user-email` | Halts, changing nothing, when non-null emails repeat ignoring case; otherwise replaces `idx_users_email_upper` with the unique `uk_users_email_upper` on `upper(email)`. | One index enforces unique optional email and serves the case-insensitive sign-in lookup. The operator resolves duplicates by hand, as the halt message names no address. |
| `010-staff-bootstrap-and-audit` | Creates `staff_bootstrap` and `security_audit_events` with their checks, foreign keys and index. | Implements the one-time first-Admin bootstrap and the security audit trail. Formerly `010-staff-mfa`; its MFA tables and session columns were removed before the first release. |
| `011-staff-role-changes` | Converts legacy multi-role rows to each highest role, enforces exactly one role at commit, adds roles_version and user_role_changes. | Conversion preserves sessions; an actual assignment atomically versions, audits and revokes sessions. |
| `012-user-profile` | Adds optional name/DOB, version and constrained account state to `users`. | Existing accounts default to active/version zero. |
| `014-role-required-search-path` | Pins the `user_role_required()` trigger function's `search_path` to the schema it was migrated into, then `pg_temp`. | The one-role check reads this schema's `users` and `user_roles` whatever the writing session's search path, so operator SQL neither fails nor checks same-named tables elsewhere. Fixes 011 forward without editing it. |
| `017-saved-addresses` | Owner-scoped composite address keys, one-default partial uniqueness, bounded fields and owner/time-only successful-change rows with cascading User foreign keys. | User-locked Java rules enforce the cap and configurable Dhaka allowances without schema count constraints; saved addresses have no incoming references. |
| `019-current-password-attempt-limits` | Creates `current_password_attempt_limits` with a cascading User FK and an attempts CHECK. | Replaces the former `019-account-email-recovery`; `018-staff-mfa-recovery` was deleted. |
| `020-admin-profile-access` | Adds metadata-only Admin profile read events, nullable actor/subject foreign keys, bounded row shapes and time indexes. | Additive, forward-only evidence survives User removal; existing tables and applied history are unchanged. |
| `021-catalog-imports` | Adds `catalog_imports` with hash and count checks, a nullable actor FK and a partial unique index on creating file hashes. | Makes import apply idempotent per client id and refuses re-creating Products from the same file; additive and forward-only. |
| `022-catalog-import-derived-cells` | Adds `catalog_imports.derived_cells_ignored` (NOT NULL, default 0, checked 0–1000). | Records the Ticket 22.01 count of rows whose derived export cells were edited, so a replay returns it; existing rows read 0. Additive and forward-only. |
| `022-catalog-version` | Adds `catalog_version` with the singleton and non-negative checks and seeds the one row at version 0 with a random generation. | The storefront's cached catalog reads are keyed by this version, so an edit is visible on the next request after its commit; additive and forward-only. |
| `024-account-recovery` | Adds `account_recovery_checks` with its checks, nullable `SET NULL` User FKs, the one-live-code partial unique index and the target/time index. | Ticket 07 support-assisted recovery; additive, existing tables unchanged. |
| `025-orders` | Adds `orders` (two partial unique placement indexes, unique Tracking Number, owner and money checks), `order_lines` (snapshot lines, money and Discount checks) and `outbox_events` (one `ORDER_PLACED` per Order). | Ticket 25 durable COD Orders; additive, existing tables unchanged. |
| `026-notification-deliveries` | Adds `notification_deliveries` (one row per outbox event and channel, unique dedupe key, state-shape check, due and lease partial indexes). | Ticket 26 durable notification delivery state; additive, `outbox_events` unchanged. |
| `034-order-confirmation` | Adds `orders.version` (default 0) and `ix_orders_status_placed`, widens `ck_orders_status` to `CONFIRMED` and `ck_outbox_events_type` to `ORDER_CONFIRMED`, and adds `order_status_changes`. | Ticket 34 staff confirmation; existing rows kept with `version = 0`. |
| `044-guest-order-lookup` | Adds the partial index `ix_orders_guest_mobile` on `orders (mobile, placed_at, id)` for guest Orders. | Ticket 44 staff guest-Order search; no row or constraint changes. |
| `045-guest-password-regeneration` | Creates `guest_password_regenerations` (audit row per recorded command, version and outcome checks, unique resulting version per Order). | Ticket 45 staff guest password regeneration; no existing row or column changes. |

When a later ticket changes persistence, add a new append-only changeset and
update this page in the same change. Do not rewrite an applied changeset to
make the diagram look current; record the historical transition instead. The
one exception was the pre-release removal recorded above.

## Update checklist

Update this document whenever any of the following changes:

1. A Liquibase changeset creates, renames, alters or removes a table, column,
   index, constraint or trigger.
2. A JPA entity changes its table/column mapping, relationship, fetch mode,
   enum persistence or ownership rule.
3. A repository/service introduces a new persistence boundary or changes a
   uniqueness, cascade, transaction or privacy invariant.
4. A ticket adds a data boundary or changes which data remains deferred.

After editing, compare the ER diagram and invariant tables with the current
changelog and entity mappings, then run the backend migration/integration
checks. This page documents the current architecture; future tables should be
added only when their ticket and migration exist.

Password sign-in locks the User FOR SHARE before inserting the session and chooses its lifetime from the locked role. Bearer authentication locks the User FOR SHARE before reading the active session and role in one ordinary transaction, then releases the lock before route handling. Role assignment locks actor/target Users in UUID order FOR NO KEY UPDATE, then revokes active sessions in id order in the same transaction as role/version/audit writes. Refresh takes token then session and never locks User. All future session creation or revoke-all operations preserve User-before-session ordering.

## Ticket 14 catalog data

Changeset `013-catalog` adds `product_categories`, `products`, and `product_changes`. Categories have stable UUIDs, names unique under `lower(name)`, active flags, and manual edit versions. A Product stores immutable MEDICINE/EQUIPMENT kind, a staff-defined Sale Unit and category, optional BDT amounts as `NUMERIC(9,2)`, active and `require_validation` flags, and a manual version. The category foreign key restricts deletion so inactive categories remain linked to existing Products.

Database checks enforce positive exact amounts, selling price no greater than MRP when present, no MRP without a selling price, and no active unpriced Product. Kind checks distinguish medicine-only attributes. History rows retain fixed change types, actor/time/request identity, and old/new price, MRP and validation values without free-text product content. The Product history foreign key restricts deletion. There are no stock, quantity, batch, expiry or pack-conversion columns.

The forward `013-catalog-finite-money` changeset preserves applied catalog history and adds upper-bound checks to nullable Product prices. Combined with the original positive checks, only finite BDT values 0.01–9999999.99 can be stored; PostgreSQL numeric NaN is refused.

## Ticket 15 image metadata

Additive Liquibase changeset `015-product-images` creates `product_images` and `retired_product_image_ids`; earlier changesets and Product rows stay unchanged. The image table holds metadata and a canonical object key, never image bytes. Its Product foreign key restricts deletion of a Product with images; nullable audit User references become null when a User is deleted.

Database checks enforce Product/key ownership, JPEG/PNG content type, positive size up to 3,145,728 bytes, dimensions1–4096, lowercase SHA-256, normalized optional alt text, order0–7 and nonnegative version. Unique object keys prevent two rows claiming an object; deferred uniqueness of `(product_id, display_order)` permits a reorder/replacement inside one transaction and caps the Product at eight rows. Image commands explicitly check that constraint before commit.

Removed/replaced UUIDs remain retired permanently so public image URLs cannot be reused. Blob data lives in the namespace owned by `ObjectStorage`: a folder under the local root or, with provider `s3`, a key prefix in the bucket (Ticket 79). Changing the provider moves no data. A forward fix adds a new changeset after015; a destructive backout must first remove that namespace's objects to avoid orphaning them. Ticket14's Product reads/edits remain compatible with the additive tables; `ChangelogMigrationIT` verifies the upgrade and `ApplicationUpgradeMigrationIT` the image order failure with a later Product edit.
## Ticket 16 Discount data

Changeset 016-discounts appends discounts and discount_changes without altering products. Each Discount has exactly one restrictive Product/Category reference, percentage-or-flat exact value, date interval, optional explicit end, manual version and actor timestamps. Checks enforce whole 1–99 percentage, finite positive flat amount and date ordering. Audit rows copy mutation values and dates; they never track subsequent edits. Product Discount start/end events are derived at read time and never inserted into product_changes. Existing Products remain unchanged during the upgrade; rollback drops audit rows/table before discounts after consumer review, while operational corrections append a new forward changeset.

Ticket 18: no schema change; the homepage offers read uses existing `products`, `product_categories`, `discounts` and `product_images` tables.
## Ticket 12 saved addresses

017-saved-addresses adds saved_addresses with primary key (user_id,id), a cascading User foreign key, bounded text/mobile/version checks and a unique partial default index. The ordered owner index supports created_at/id list and successor selection. Saved_address_changes records only an owner and instant, cascades with User deletion, and is indexed by owner/time. The service prunes changes older than both current period starts and serializes cap/default/allowance decisions on the User row. Three addresses and the configurable change limits remain Java rules; there are no count triggers or references to a saved-address row. Order snapshot and retained-User closure erasure belong to Tickets 25 and 47.

```mermaid
erDiagram
    users ||--o{ saved_addresses : owns
    users ||--o{ saved_address_changes : counts
    saved_addresses {
        UUID user_id PK,FK
        UUID id PK
        VARCHAR label
        VARCHAR recipient_name
        VARCHAR mobile
        VARCHAR address_line
        VARCHAR city
        BOOLEAN is_default
        BIGINT version
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    saved_address_changes {
        UUID id PK
        UUID user_id FK
        TIMESTAMPTZ changed_at
    }
```

## Ticket 13 profile-access metadata

Changeset 020-admin-profile-access adds admin_profile_access_events without rewriting existing tables. Assigned UUID, occurred_at, nullable actor/subject User references, bounded kind/data_groups/filter_kind, result_count and request_id describe successful reads without personal data or filter text. Both foreign keys use ON DELETE SET NULL so profile removal preserves metadata; actor/time and subject/time indexes support those actions.

Database checks distinguish PROFILE_VIEW (PROFILE,ADDRESSES, no filter/count) from PROFILE_SEARCH (SUMMARY, null subject, optional allowed filter kind, count 0–50). The append-only entity maps every column non-updatable and adds no mutation/reporting API or trigger. Reads and audit insertion share one transaction. Additive deployment rollback means redeploying the prior jar; migration fixes go forward, preserving audit evidence. Retention/purge and completed Account Closure remain Ticket 47.

## Ticket 19 search extension

Changeset `021-search-trigram-extension` installs `pg_trgm` (guarded `sqlCheck` precondition, `onFail: MARK_RAN`); it creates no table, column, index or view. Privilege note: `pg_trgm` is a trusted extension, so the migrating role needs `CREATE` on the database, or a DBA installs it first and the changeset is marked as run; its functions must be reachable through the application role's search path. Each test cluster needs it pre-installed once in schema `public` by a superuser (`CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` on `medi_wish_test`); integration connections use `currentSchema=<run schema>,public` and the harness fails fast when it is missing, so no run installs it into its own schema. No trigram index is built (P2, a recorded deviation from ADR-0017): the ranking query scores every listed row. Escalation path: a GIN `gin_trgm_ops` index with the operator form, or an external engine, when measured queries on the real catalog exceed the Ticket 59 budget. Operational note: the `021` precondition checks `pg_extension` database-wide, so it is marked as run even when `pg_trgm` sits in a schema outside the application role's search path; operators must then put that schema on the search path, or search fails at query time.

## Ticket 21 catalog imports

Changeset `021-catalog-imports` adds `catalog_imports` without changing existing tables. Apply claims the client import id with `INSERT ... ON CONFLICT (id) DO NOTHING`, runs the Product commands and records the counts in the same transaction, so a rolled-back import leaves no row. A replay with the same id and file hash returns the stored counts; another hash is an id conflict. The partial unique index on `file_sha256` where `created_count > 0` backs the already-applied refusal, while files that only update or change nothing may repeat. Product changes keep their ordinary history rows. A forward fix uses a new changeset; `ChangelogMigrationIT` proves fresh and occupied upgrades and `CatalogMigrationIT` the constraints. Changeset `022-catalog-import-derived-cells` adds `derived_cells_ignored` (default 0, `ck_catalog_imports_derived_cells` 0–1000); applied imports keep every other value and replay with 0.

## Ticket 20 catalog version

Changeset `022-catalog-version` adds the single-row `catalog_version` table; no existing table changes. `CatalogVersion.markChanged()` increments it once per transaction, in a `beforeCommit` synchronization after flushing the entity writes, iff the command wrote a row of `products`, `product_categories`, `discounts` or `product_images` (writes only to `catalog_imports`, `product_changes` or `discount_changes` do not). Marking outside a read-write transaction with transaction synchronization throws `IllegalStateException`, since the bump could never run. **Lock duration:** the counter is each transaction's last lock, so its row lock is held only from that `UPDATE` to commit; a 1,000-row import does not block other staff edits for its whole run, and lock order (entity rows, then counter) cannot form a cycle. Catalog writes stay at READ COMMITTED; under REPEATABLE READ a concurrent bump would fail with `40001`. If the `UPDATE` fails or touches other than one row, the whole command rolls back (`500 INTERNAL_ERROR`); there is never a committed catalog change without its bump. `GET /api/catalog/version` reads the row on every request, so an API restart continues from the database. `generation` distinguishes a re-created database whose counter restarted; a restore copies the row, so the site must be restarted after a database restore (Ticket 58).

**Data-changeset bump rule:** a Liquibase data changeset or manual SQL that changes `products`, `product_categories`, `discounts` or `product_images` must also run `UPDATE catalog_version SET version = version + 1, updated_at = now() WHERE id = 1` in the same transaction, or cached storefront pages keep the old data until the 600 s backstop. Backend integration fixtures that seed by SQL (`SearchCatalogFixture`, `ConcurrentCatalogIT`) skip the bump, which is harmless because no site cache is involved; browser helpers that write SQL and then open a store page must bump. `ChangelogMigrationIT` proves the fresh and upgrade paths and the constraints.

## Ticket 24 account cart

Changeset `023-account-cart` adds two tables and changes no existing one. `cart_lines` has the key `(user_id, product_id)`, FKs to `users` and `products`, `quantity` 1-99 (`ck_cart_lines_quantity`), a per-User display `position` (`uk_cart_lines_position`), an optional `seen_price NUMERIC(9,2) > 0`, and `created_at`/`updated_at`. `cart_merges` has the key `(user_id, merge_id)`, an FK to `users`, `outcome JSONB` (merged, capped and not-merged Product ids with reasons) and `applied_at`. Lines and merge records are written only after locking the User row; the 50-line limit is enforced in that locked transaction, not by a constraint. A Product row is never deleted (soft delete), so the Product FK does not block catalog commands. No catalog version bump is involved: cart writes do not touch catalog tables. `ChangelogMigrationIT` proves fresh and occupied upgrades and `CatalogMigrationIT` the constraints.

## Ticket 07 account recovery

Changeset `024-account-recovery` adds `account_recovery_checks`; no existing table changes. A row is append-only history (actor, target, method, outcome, time, request id); only `code_hash`, `wrong_codes` and `completed_at` ever change. The code is live while `code_hash` is set: a new `VERIFIED` check, the fifth wrong code, an expired attempt and completion all set it to null, and the partial unique index makes a second live code per target impossible. A new `VERIFIED` check ends the old code before inserting its own row. Completion locks `users`, then the live `account_recovery_checks` row, then `user_sessions`; the command takes `current_password_attempt_limits` between the User lock and the recovery row. Deleting a User keeps its recovery history with null references. `ChangelogMigrationIT` covers fresh install and upgrade, `StaffRoleMigrationIT` the constraints.

## Ticket 25 orders

Changeset `025-orders` adds `orders`, `order_lines` and `outbox_events`; no existing table changes and the catalog version is not bumped. Column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-25-orders-025).

```mermaid
erDiagram
    users |o--o{ orders : "places (account Orders only)"
    orders ||--|{ order_lines : "1 to 50 snapshot lines"
    orders ||--|| outbox_events : "one ORDER_PLACED"
    orders {
        UUID id PK
        VARCHAR_12 tracking_number UK "MW-XXXX-XXXX Crockford"
        VARCHAR_24 status "PLACED"
        VARCHAR_16 payment_method "COD"
        UUID customer_user_id FK "account owner, else null"
        CHAR_64 guest_binding_hash "SHA-256 of the binding cookie"
        VARCHAR_160 guest_password_verifier "argon2id"
        UUID placement_id "unique per owner scope"
        CHAR_64 request_fingerprint
        VARCHAR recipient_name_mobile_address_line_city "copied address"
        NUMERIC items_total_saving_total_delivery_fee_original_total
        DATE priced_on
        TIMESTAMPTZ placed_at
    }
    order_lines {
        UUID order_id PK,FK
        SMALLINT line_number PK "1..50"
        VARCHAR_16 item_type "PRODUCT"
        UUID item_id "no FK: evidence outlives catalog edits"
        VARCHAR name_generic_name_sale_unit
        INTEGER quantity "1..99"
        NUMERIC selling_price_mrp_unit_price_unit_saving_line_total
        UUID discount_id "with target type, kind, value: all or none"
    }
    outbox_events {
        UUID id PK
        VARCHAR_32 event_type "ORDER_PLACED"
        UUID order_id FK
        TIMESTAMPTZ created_at
    }
```

Invariants:

- **Owner:** exactly one of `customer_user_id`, or `guest_binding_hash` plus an `$argon2id$` verifier (`ck_orders_actor`). The raw binding cookie value and the plain guest password are never stored.
- **Placement identity:** the partial unique indexes `uk_orders_account_placement (customer_user_id, placement_id)` and `uk_orders_guest_placement (guest_binding_hash, placement_id)` allow one Order per `(scope, placementId)`. The insert is `INSERT ... ON CONFLICT DO NOTHING` without a target, so a taken placement and a taken Tracking Number (`uk_orders_tracking`) both return 0 rows; the service tells them apart by looking the placement up again.
- **Money:** `original_total = items_total + delivery_fee`; each line has `unit_price + unit_saving = selling_price` and `line_total = unit_price * quantity`. Lines copy the Product, price and Discount values at placement and have no FK to `products` or `discounts`, so later catalog edits never change an Order.
- **Immutability:** nothing updates or deletes an Order, line or outbox row in this ticket. The outbox row is written in the placement transaction (`uk_outbox_events_order` per type); no consumer exists yet.
- **Transactions and locks:** pricing reads Products and Discounts in one read-only `REPEATABLE_READ` snapshot; the write is `READ_COMMITTED`. An account placement locks `users` first, then reads `cart_lines` and `saved_addresses`, inserts `orders`, `order_lines` and `outbox_events`, and deletes the User's `cart_lines`. A guest placement takes no row lock; the unique indexes settle a race.
- **Retention:** account Orders reference `users` without cascade; closure erasure belongs to Ticket 47.

`ChangelogMigrationIT` proves the fresh and upgrade paths and a no-op rerun, `OrderMigrationIT` every constraint.

## Ticket 26 notification deliveries

Changeset `026-notification-deliveries` adds `notification_deliveries`; `outbox_events` stays immutable (an event is `QUEUED` until it has delivery rows, then `PROCESSED`). Column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-26-notification-deliveries-026).

```mermaid
erDiagram
    outbox_events ||--o{ notification_deliveries : "one per channel"
    notification_deliveries {
        UUID id PK
        UUID outbox_event_id FK "unique with channel"
        VARCHAR_8 channel "SMS or EMAIL"
        CHAR_20 dedupe_key UK "Crockford, sent on every attempt"
        VARCHAR_8 state "PENDING SENDING SENT FAILED UNKNOWN"
        SMALLINT attempts
        TIMESTAMPTZ next_attempt_at "PENDING only"
        TIMESTAMPTZ claimed_until "SENDING only"
        VARCHAR_24 outcome "null when SENT"
        TIMESTAMPTZ created_at_updated_at
    }
```

Invariants:

- **Shape:** `ck_notification_deliveries_shape` allows a due time only while `PENDING` and a lease only while `SENDING`; `SENT` has no outcome, `FAILED` has one, `UNKNOWN` only `PROVIDER_UNKNOWN` or `INTERRUPTED`.
- **Fan-out:** `uk_notification_deliveries_event_channel` and `INSERT ... ON CONFLICT DO NOTHING` keep one row per event and channel under concurrent workers.
- **Claim and fence:** a claim is one `UPDATE ... RETURNING` over a `FOR UPDATE SKIP LOCKED` pick (index `ix_notification_deliveries_due`) that increments `attempts`; a result is written only while `attempts` still matches. Expired leases are found through `ix_notification_deliveries_lease`.
- **Privacy:** no recipient, text or payload is stored; text is rendered at send time.
- **Retention:** rows reference `outbox_events` without cascade; nothing deletes them in this ticket.

## Ticket 33 Order history reads

No schema change: no changeset, table, column or index. The history reads run in a read-only `REPEATABLE_READ` transaction: `count(*)` and one page (`LIMIT 20 OFFSET n`, `ORDER BY placed_at DESC, id DESC`) of the owner's `orders`, both filtered by `customer_user_id = :userId`; the detail reads one `orders` row by `id` **and** `customer_user_id`, then its `order_lines` by `order_id` in `line_number` order (primary keys). The owner filter uses the partial unique index `uk_orders_account_placement (customer_user_id, placement_id) WHERE customer_user_id IS NOT NULL`; with 2,000 account Orders over 100 Users plus 2,000 guest Orders after `ANALYZE`, `EXPLAIN` shows a Bitmap Index Scan on it for both queries (plan check on 2026-12-07), and the per-User sort is over a handful of rows. The Order and its lines commit together at placement, so a read never sees a partial Order.

## Ticket 30 guest credential version

`027-guest-order-credential-version` adds `orders.guest_credential_version INTEGER NOT NULL DEFAULT 1` (`ck_orders_guest_credential_version >= 1`). A guest lookup reads `id, guest_password_verifier, guest_credential_version` by `tracking_number` with `customer_user_id IS NULL` (`uk_orders_tracking`, one statement); a read takes the Order by primary key, `customer_user_id IS NULL` and the token's version, then its `order_lines` (two statements, the same for 1 and 50 lines, `GuestOrderTrackingIT`). No new index or table; limiter state is not stored.

## Ticket 34 Order confirmation

Changeset `034-order-confirmation`; column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-34-order-confirmation-034).

```mermaid
erDiagram
    orders ||--o{ order_status_changes : "one per transition"
    orders ||--o{ outbox_events : "ORDER_PLACED, at most one ORDER_CONFIRMED"
    users |o--o{ order_status_changes : "actor, SET NULL"
    order_status_changes {
        UUID id PK
        UUID order_id FK
        VARCHAR_24 from_status "PLACED"
        VARCHAR_24 to_status "CONFIRMED"
        BIGINT order_version "after the change, unique per Order"
        UUID actor_user_id FK "nullable"
        TIMESTAMPTZ occurred_at
        VARCHAR_64 request_id
    }
```

Invariants:

- **One transition.** The confirm locks the `orders` row (`FOR UPDATE OF o`), checks the carried `version` and `PLACED`, then sets `CONFIRMED` and `version + 1` with one audit row and, for an account whose customer has an email, one `ORDER_CONFIRMED` outbox row, all in one `READ_COMMITTED` transaction. `uk_order_status_changes_version` and `uk_outbox_events_order` back this in the database; a failure rolls all three writes back.
- **Snapshot.** No statement writes any other `orders` column or any `order_lines` row; `version` changes only with a fulfillment status (guest-credential rotation and notification work must not bump it).
- **Reads.** The queue counts and pages `orders` in one `REPEATABLE_READ` read-only transaction; the Placed tab (`placed_at ASC, id ASC`) and Confirmed tab (`DESC`) use `ix_orders_status_placed`. With 10,000 synthetic Orders after `ANALYZE` (`StaffOrderPerformanceIT`, 2026-12-08), the filtered tabs were Index Scans on it (about 0.1 ms) and the All tab a top-N heapsort over a sequential scan (about 4 ms, budget 50 ms). The detail reads the row by primary key, its lines and its status changes.
- **Privacy.** `users` is read only for the audit actor's username and, under the confirm lock, the customer's email presence (a boolean, never returned or stored).

## Ticket 44 guest Order lookup

Changeset `044-guest-order-lookup` adds only the partial index `ix_orders_guest_mobile (mobile, placed_at, id) WHERE customer_user_id IS NULL` on `orders`; column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-44-guest-order-lookup-044). It serves the mobile-filtered guest page in order; the Tracking Number filter uses `uk_orders_tracking`. The unfiltered page scans guest Orders and sorts, accepted at launch scale (Ticket 59 owns load). `GuestOrderSearchRepository` reads `orders` only.

## Ticket 45 guest password regeneration

Changeset `045-guest-password-regeneration` creates `guest_password_regenerations`, an audit table with one row per recorded command (the command id is the primary key): Order FK, actor FK (`ON DELETE SET NULL`), the methods, outcome, note, expected and resulting credential version, time and request id. `VERIFIED` rows have `credential_version = expected_version + 1`, `NOT_VERIFIED` rows `NULL`; `uk_guest_password_regenerations_version (order_id, credential_version)` allows one verified command per resulting version. It holds no password, verifier or hash. The only write to `orders` is `guest_password_verifier` and `guest_credential_version`, by `GuestPasswordRepository` at an expected version under the row lock. Column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-45-guest-password-regeneration-045).

## Ticket 32 guest password email

Changeset `032-guest-password-email` (after 045 in the file) adds the single-row `store_settings` (`guest_password_email_enabled`, default false, with `updated_at` and `updated_by`), the nullable `orders.guest_email` (guest Orders only, `ck_orders_guest_email`) and `guest_password_emails`, one nonsecret outcome row per send command: Order FK, credential version, unique 20-symbol message id, state `SENDING`/`SENT`/`FAILED`/`UNKNOWN` with `completed_at` null exactly while `SENDING`, time and request id; index on `order_id`. It holds no recipient, text, password or hash. Existing rows are kept with `guest_email` null. Column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md#ticket-32-guest-password-email-032).

## Ticket 53 operational monitoring

No schema change. The operations check reads `notification_deliveries` and `outbox_events` read-only through `NotificationRepository.backlog` (one statement of four scalar subqueries, in a read-only `READ_COMMITTED` transaction, once per `check-interval`): oldest due `PENDING` row, oldest expired `SENDING` lease, oldest known-type event without delivery rows, and the count of `FAILED`/`UNKNOWN` rows updated within `exhausted-window` (expected outcomes `REJECTED` and `NO_RECIPIENT` excluded). It writes nothing; alert episodes live in memory only. The Hikari data source sets `logServerErrorDetail=false`, so PostgreSQL error details (such as a duplicated unique value) stay out of exception messages and logs.

## Ticket 37 manual review

Changeset `037-manual-order-review`; column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

```mermaid
erDiagram
    orders ||--o{ order_reviews : "approvals per revision, at most one rejection"
    users |o--o{ order_reviews : "actor, SET NULL"
    order_reviews {
        uuid id PK
        uuid order_id FK
        varchar decision "APPROVED or REJECTED"
        int contents_revision
        bigint order_version "unique per Order"
        varchar reason "rejection only, 1 to 500"
        uuid actor_user_id FK
        timestamptz occurred_at
        varchar request_id
    }
```

- `orders.contents_revision INTEGER NOT NULL DEFAULT 1` (`ck_orders_contents_revision`); Ticket 39 will raise it on a material revision, which voids earlier approvals.
- `ck_orders_status` admits `CANCELLED`; `ck_order_status_changes_transition` admits `PLACED|CONFIRMED → CANCELLED`; `ck_outbox_events_type` admits `ORDER_REJECTED`.
- `order_reviews` constraints: `ck_order_reviews_decision`, `_revision`, `_version`, `_reason` (rejection needs a non-blank reason, approval has none), `uk_order_reviews_version`, partial unique `uk_order_reviews_approval (order_id, contents_revision)` and `uk_order_reviews_rejection (order_id)`.
- The review state is derived from these rows (never stored). Additive only; rollback is a forward fix.

## Ticket 54 environment identity

Changeset `054-environment-identity` creates the empty, at-most-one-row table `environment_identity` (`id SMALLINT` primary key `CHECK (id = 1)`, `environment TEXT NOT NULL CHECK (environment IN ('production', 'testing'))`, `claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()`), per schema. Only `DatabaseEnvironmentClaim` writes the row, on the schema's first application start after the changeset (first-Admin command included), under the transaction advisory lock `(54, hashtext(current_schema()))`; later starts of the other identity are refused before any changeset. The identity is not a Liquibase parameter, so the checksum is identity-independent and a direct changelog run leaves the table empty. A pre-054 schema (for example `medi_wish_dev`) is claimed by its first post-upgrade start. Never re-stamp the row by hand. Column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

## Ticket 40 dispatch

Changeset `040-dispatch` (appended after `054-environment-identity`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

```mermaid
erDiagram
    orders ||--o{ order_assignments : "one row per ready or reassignment"
    users |o--o{ orders : "delivery_person_user_id"
    users |o--o{ order_assignments : "delivery person and actor, SET NULL"
    order_assignments {
        uuid id PK
        uuid order_id FK
        uuid delivery_person_user_id FK
        bigint order_version "unique per Order"
        uuid actor_user_id FK
        timestamptz occurred_at
        varchar request_id
    }
```

- `orders` gains `delivery_person_user_id`, `dispatched_contents_revision` and `dispatched_at`; `ck_orders_assignee` (an assignee while Ready or Out), `ck_orders_dispatch` (both dispatched columns exactly when Out, revision within `1..contents_revision`) and the partial index `ix_orders_delivery_person` for the delivery list.
- `ck_orders_status` admits `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`; `ck_order_status_changes_transition` admits `CONFIRMED → READY_FOR_DELIVERY`, `READY_FOR_DELIVERY → OUT_FOR_DELIVERY` and `READY_FOR_DELIVERY → CANCELLED`; `ck_outbox_events_type` admits `ORDER_OUT_FOR_DELIVERY`.
- Eligibility is never stored; it is read from `users` and `user_roles`. Additive only; rollback is a forward fix.

## Ticket 41 delivery outcomes

Changeset `041-delivery-outcomes` (after `040-dispatch`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- `ck_orders_status` admits `FAILED_DELIVERY`, `DELIVERED`, `RETURNED`; `ck_orders_assignee` and `ck_orders_dispatch` require the assignee and the dispatched snapshot in Out and the three new statuses; `ix_orders_delivery_person` keeps its Ready/Out predicate.
- `order_status_changes.note VARCHAR(500)` with `ck_order_status_changes_note`: present exactly on `FAILED_DELIVERY` changes and never blank. `ck_order_status_changes_transition` admits Ticket 40's six pairs plus `OUT → DELIVERED`, `OUT → FAILED_DELIVERY`, `FAILED_DELIVERY → OUT`, `FAILED_DELIVERY → RETURNED`.
- `ck_outbox_events_type` admits the three outcome types. The `uk_outbox_events_order` constraint becomes a partial unique index on `(order_id, event_type)` excluding `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`, which repeat with retries; `ix_outbox_events_order (order_id)` keeps per-Order reads indexed.
- Existing rows are unchanged (`note` null). Rollback is a forward fix.

## Ticket 52 notification follow-up

Changeset `052-notification-follow-up` (appended after `041-delivery-outcomes`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- `notification_deliveries` gains nullable `followed_up_at` and `followed_up_by` (FK to `users`, `ON DELETE SET NULL`) and `ck_notification_deliveries_follow_up` (a who implies a when). `followed_up_at` alone marks a `FAILED` or `UNKNOWN` delivery as followed up; the columns are the audit record of "Mark followed up".
- No new index: the per-Order read (which numbers each type's events by `created_at, id` as `occurrence`) and the failed-list `EXISTS` probe use `ix_outbox_events_order` (the partial `uk_outbox_events_order` cannot serve a bare `order_id` probe since `041-delivery-outcomes`) and `uk_notification_deliveries_event_channel`; the follow-up `UPDATE` picks the `occurrence`-th event of a type through the same index. Final performance at volume is Ticket 59's.
- The follow-up `UPDATE` writes only the two columns, never the delivery state, attempts, schedule or `updated_at`. Additive only; rollback is a forward fix.
- Occurrence stability assumes a non-decreasing application clock (D12): an event written with an earlier `created_at` than an existing same-type event would renumber the later ones; equal timestamps are ordered by `id` in both the read and the `UPDATE`, which an integration test pins.

## Ticket 42 COD collections

Changeset `042-cod-collections` (appended after Ticket 52's `052-notification-follow-up`, which follows `041-delivery-outcomes`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- New table `cod_collections`: Order FK, `amount NUMERIC(13,2) > 0`, `collected_at ≤ recorded_at`, optional non-blank `note`, `order_version > 0` (unique per Order), recorder and voider `ON DELETE SET NULL` (rows outlive account closure as transaction evidence), `request_id`, and the void columns `voided_at`, `voided_by_user_id`, `void_reason`, `void_order_version`, set together with a non-blank reason and a later version (`ck_cod_collections_void`).
- Indexes: `uk_cod_collections_active (order_id) WHERE voided_at IS NULL` (at most one active collection; serves the detail, the C8 read and the Cash to record `NOT EXISTS`), `uk_cod_collections_version (order_id, order_version)` (the detail's order).
- The note-when-the-amount-differs rule (OD5) is application-level: payable lives on `orders`. No change to `orders`, `outbox_events` or any earlier CHECK. Rollback is a forward fix.

C8 read seam (for Tickets 35, 49 and 50): collected = the active row's `amount` or 0, read after the Order row lock `FOR UPDATE` (every collection writer holds it); refundable excess = `max(0, collected − orders.original_total)`; Paid = `DELIVERED` with an active collection; collections in a period count active rows by `collected_at` (Asia/Dhaka days), never voided ones.
## Ticket 38 cancellation cutoff

Changeset `038-cancel-policy` (appended last, after Ticket 42's `042-cod-collections`, which rewrites none of the checks 038 replaces); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- `store_settings.cancellation_cutoff VARCHAR(24) NOT NULL DEFAULT 'READY_FOR_DELIVERY'` with `ck_store_settings_cancellation_cutoff` (`CONFIRMED`, `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY`). The existing row takes the default.
- `cancellation_cutoff_changes`: one audit row per actual change (`old_cutoff`, `new_cutoff`, `actor_user_id` FK to `users` `ON DELETE SET NULL`, `occurred_at`, `request_id`), with value checks and `old <> new`; `ix_cancellation_cutoff_changes_occurred (occurred_at DESC, id DESC)` serves the newest-20 read. Changing the cutoff writes no Order, status change or outbox row.
- `order_status_changes.by_customer BOOLEAN NOT NULL DEFAULT FALSE` with `ck_order_status_changes_by_customer`: true only on a `CANCELLED` change with no actor. `ck_order_status_changes_note` now admits a note on `CANCELLED` as well as `FAILED_DELIVERY` (still required on `FAILED_DELIVERY`, never blank) and forbids one on a customer change. That the staff support cancellation always has a reason is an application rule: the check still allows a null note on `CANCELLED`, as a Ticket 37 rejection writes.
- `ck_outbox_events_type` admits `ORDER_CANCELLED`, which the existing `uk_outbox_events_order` keeps to one per Order.
- No status or transition check changes: `041` already allows Placed, Confirmed and Ready → Cancelled. Locks: the customer cancel takes the Order row `FOR UPDATE`, then the settings row `FOR SHARE`; the setting PUT takes only the settings row `FOR UPDATE`, so the order never inverts. Existing rows keep `by_customer = FALSE`. Rollback is a forward fix.

## Ticket 35 refund requests

Changeset `035-refund-requests` (appended after Ticket 38's `038-cancel-policy`; Ticket 39's `039-order-revisions` follows it); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- New table `refund_requests`: one row per request, `source` `CUSTOMER` or `COLLECTION_EXCESS`, `state` `PENDING_REVIEW`, `APPROVED`, `REJECTED` or `WITHDRAWN`, the requested amount and customer reason, the Order version it was opened at, and the decision columns (approved amount, reason, decider `ON DELETE SET NULL`, time and later version), tied together by `ck_refund_requests_customer` and `ck_refund_requests_decision`. Rows are never deleted.
- Indexes: `uk_refund_requests_open (order_id) WHERE state IN ('PENDING_REVIEW','APPROVED')` (one open request per Order, the backstop for concurrent submits), `ix_refund_requests_order (order_id, order_version)` (detail order), `ix_refund_requests_pending (requested_at, order_id) WHERE state = 'PENDING_REVIEW'` (Refunds tab).
- `outbox_events` gains `refund_request_id` (nullable FK), set exactly for the three `REFUND_*` types (`ck_outbox_events_refund`); `ck_outbox_events_type` lists eleven types (038's `ORDER_CANCELLED` kept; Ticket 39 then adds `ORDER_REVISED`, twelve); `uk_outbox_events_order` excludes the refund types (so `ORDER_CANCELLED` stays one per Order) and `uk_outbox_events_refund (refund_request_id, event_type)` allows one intent of each type per request.
- Backfill: one pending excess request for each active collection above its Order's original total. Rollback is a forward fix.

Every writer holds the Order row lock `FOR UPDATE` and bumps `orders.version`; refund rows are read in later statements (`READ_COMMITTED`). Completed refunds (R) are 0 until Ticket 36.

## Ticket 39 order revisions

Changeset `039-order-revisions` (appended after `035-refund-requests`; Ticket 36's `036-refund-records` follows it) records support-agreed Product removals and quantity reductions as an append-only ledger; the stored placement (`order_lines`, `orders` money columns, `original_total`) is never rewritten.

- `orders.revision_number INTEGER NOT NULL DEFAULT 1` (`ck_orders_revision_number`, 1 to 21): 1 is as placed, so an Order holds at most 20 revisions. A material revision (a change to a placement-snapshot `require_validation` line) also raises `orders.contents_revision`, so earlier approvals no longer count and review is pending again.
- `order_revisions`: UUID primary key; Order FK; `revision_number` 2 to 21 (`uk_order_revisions_number`); `order_version` (`uk_order_revisions_version`), the Order version the revision produced; `items_total`, `saving_total`, `delivery_fee`, `total` (checks `total = items_total + delivery_fee`); `note` 1 to 500 characters; nullable `actor_user_id` (`SET NULL`), `occurred_at`, `request_id`.
- `order_revision_lines`: primary key `(order_id, revision_number, line_number)`; the full snapshot of the revision with `previous_quantity`, `quantity` (0 to 99) and `line_total` (`quantity x unit_price`); foreign keys to its revision and to the stored line.
- The current figures of an Order are the `order_revisions` row whose number equals `orders.revision_number` and its `order_revision_lines`, read through `COALESCE` against the stored columns; a never-revised Order has neither.
- `ck_outbox_events_type` admits `ORDER_REVISED` beside Ticket 35's three `REFUND_*` types (twelve at 039); `uk_outbox_events_order` is recreated as a partial index excluding `ORDER_OUT_FOR_DELIVERY`, `ORDER_DELIVERY_FAILED`, the three `REFUND_*` types and `ORDER_REVISED`, so every revision may write its own notice and the refund `uk_outbox_events_refund` index is untouched.
- Refund arithmetic after a revision: the collection excess and a refund's cap are measured against the revised payable (`COALESCE(order_revisions.total, orders.original_total)`), not `original_total`; Ticket 35's backfill of excess requests ran before any revision existed, so it is unaffected. Ticket 36's Refund record measures the excess the same way.
- Lock order: the revision takes the Order row `FOR UPDATE` first, then reads the inputs in a later statement; the delivery lock and the collection lock take the same row.

## Ticket 36 completed refunds

Changeset `036-refund-records` (appended last, after `039-order-revisions`, because development databases may already hold 039); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- New insert-only table `refunds`: one row per completed request (`uk_refunds_request`), the Order, the amount (`ck_refunds_amount`), the money date `refunded_on` (a DATE on the Asia/Dhaka calendar), the evidence `reference` (1 to 100 units) and optional `note` (1 to 500), the recorder (`ON DELETE SET NULL`), `recorded_at`, the Order version it was written at (`ck_refunds_version`) and the request id. `ix_refunds_order` serves the Order reads. There is no update or delete path.
- `refund_requests.state` gains `COMPLETED` (`ck_refund_requests_state`); `ck_refund_requests_decision` requires the decision columns for `APPROVED` and `COMPLETED`. New partial index `ix_refund_requests_approved (decided_at, order_id) WHERE state = 'APPROVED'` backs the Refunds to send queue. `uk_refund_requests_open` still covers only `PENDING_REVIEW` and `APPROVED`, so a completed request frees the Order for the next one.
- `outbox_events`: `ck_outbox_events_type` lists thirteen types (Ticket 39's `ORDER_REVISED` kept, `REFUND_COMPLETED` added), `ck_outbox_events_refund` requires the request link for the four `REFUND_*` types, `uk_outbox_events_order` excludes `ORDER_REVISED` and `REFUND_COMPLETED` beside the earlier exclusions, and `uk_outbox_events_refund (refund_request_id, event_type)` allows one intent of that type per request.
- No backfill: `R = 0` for every Order that existed before. The sum of the Refunds of an Order never exceeds its active collection (enforced by the record command under the Order row lock, D6). Rollback is a forward fix.

## Ticket 43 cancellation requests

Changeset `043-cancellation-requests` (appended last, after `036-refund-records`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- New table `cancellation_requests`: one row per Order (`uk_cancellation_requests_order`), `reason` in (`CUSTOMER_REQUEST`, `STORE_CAUSED`), non-blank `note` up to 500, `order_version > 0` (the version the request produced), actor `ON DELETE SET NULL`, `requested_at`, `request_id`. Insert-only.
- New table `cancellation_request_notes`: FK to the request by `order_id`, unique `(order_id, order_version)`, non-blank `note` up to 500, `noted_at`, actor `ON DELETE SET NULL`, `request_id`. The cap of 20 notes is an application rule.
- `ck_order_status_changes_transition` is widened by `OUT_FOR_DELIVERY` to `RETURNED` only (the Ticket 41 list is otherwise unchanged); no other check, `orders` or `outbox_events` change. Rollback is a forward fix.
- The request outcome is derived from `orders.status`; the application guarantees a request is only inserted while the Order is Out or Failed, under the Order row lock.

## Ticket 46 account closure request

Changeset `046-account-closure-requested-at` (appended last, after `043-cancellation-requests`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- `users.closure_requested_at TIMESTAMPTZ`, nullable, written together with `account_state = 'CLOSURE_REQUESTED'` by `User.requestClosure`. No new table, no session or request id and no `security_audit_events` row for the request.
- `ck_users_closure_requested`: `closure_requested_at IS NULL OR account_state <> 'ACTIVE'`. A closing account set by SQL (older fixtures) has a null time; SQL that resets an account really closed through the request back to `ACTIVE` violates the check, so Ticket 46 tests use fresh users.
- `ck_users_account_state` is unchanged; Ticket 47 widens it and adds its own completion column. Rollback is a forward fix.
## Ticket 51 report CSV export

No changeset and no new table. The export route runs the Ticket 50 summary statement once, in its read-only transaction, and writes nothing.

## Ticket 50 report reads

No changeset. One read-only statement aggregates `orders` (`placed_at`, `original_total`), active `cod_collections` (`collected_at`) and `refunds` (`refunded_on`); every one of these event dates is `NOT NULL`. No index is added: `ix_orders_status_placed` and the current volumes are enough; indexes on `placed_at`, active `collected_at` and `refunded_on` wait for a measured need (a report statement near the datasource `socketTimeout` of 3 s).

## Ticket 47 account closure completion

Changeset `047-account-closed` (appended last, after `046-account-closure-requested-at`); column-level detail: [db.changelog-master.yaml](src/main/resources/db/changelog/db.changelog-master.yaml.md).

- `ck_users_account_state` gains `CLOSED`; `users.closed_at` (set if and only if `CLOSED`) is the completion time and the anchor of a future retention policy. `closure_requested_at` is kept.
- `users.mobile` is nullable only for `CLOSED`; `ck_users_closed_profile` requires null mobile, email, full name and date of birth and the password marker `!closed` on a closed row, so a removal that misses a field fails the transaction. The username is not in the CHECK: it becomes `closed:<id hex>` except for an account with a `user_role_changes` row, which keeps it.
- `ix_users_closing` is a partial index for the sweep. No data migration: waiting accounts are completed at runtime.
- Completion deletes `saved_address_changes`, `saved_addresses`, `cart_lines`, `cart_merges` and `current_password_attempt_limits` rows of the user, revokes sessions (`account-closed`), ends live recovery codes and writes one `ACCOUNT_CLOSED` audit row. Everything else that references `users` is kept unchanged: `orders.customer_user_id` and the Order evidence, `user_roles`, the audit rows and every staff actor column. A test-scope classification of each user-referencing column (`ClosureRetentionClassification`, compared with the catalog by `AccountClosureCompletionRetentionIT`) fails when a later ticket adds one without classifying it.
- No retention duration or purge is built (no verified policy exists); the production retention gate stays open. Forward fix: a later changeset.

## Ticket 48 work queue reads

No changeset (the last stays `043-cancellation-requests`) and no new table, cache or job. Two read-only statements run in one repeatable-read snapshot: one counts and ages ten queues over `orders` (and `order_lines`, `order_reviews`, `cod_collections`, `refund_requests`, `outbox_events`, `notification_deliveries`) through the existing `StaffOrderRepository` predicates, the other counts Ready and Out Orders per assignee through `ix_orders_delivery_person`. Status queues use `ix_orders_status_placed`; Refunds use the partial refund-request indexes. The Cash to record anti-join and the Failed messages semi-join may scan `orders` as their queue tabs already do; a narrower index waits for a measured need (a dashboard statement near the datasource `socketTimeout` of 3 s), Ticket 59.

## Ticket 49 Most Sold

Changeset `049-most-sold` adds `most_sold_runs` (a singleton row: business date, the window instants and `computed_at`, all null until the first run) and `most_sold_products` (`product_id` primary key, `units > 0`, no foreign key). The nightly job locks the run row with `FOR UPDATE SKIP LOCKED` (a second instance skips quietly), deletes every stored ranking row, inserts the new ranking with one `INSERT ... SELECT`, updates the run row and bumps `catalog_version`, all in one READ COMMITTED transaction. A failure rolls everything back, so readers see the whole old or the whole new ranking and a retry cannot count anything twice. The count is the kept quantity (`RevisionSql`) of Orders that are `DELIVERED` with an active `cod_collections` row and were placed in `[D-30 00:00, D 00:00)` Asia/Dhaka; refunds and status changes are never read. The placed-time range uses the existing `ix_orders_status_placed`, and no index is added (K12 measures it; a failing measurement is a finding for Ticket 59). Readers filter listed Products (`active` and a selling price) when they read, so a deactivated Product disappears at once. Forward fix: change the calculation and reset `most_sold_runs.business_date` so the next poll recomputes. Operator note: a sale shows from the first nightly run after its Order was placed on an earlier day and is Delivered and paid; an Order placed today is outside today's window.
