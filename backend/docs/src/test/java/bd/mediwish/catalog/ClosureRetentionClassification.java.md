# `ClosureRetentionClassification.java`

Source: [`src/test/java/bd/mediwish/catalog/ClosureRetentionClassification.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ClosureRetentionClassification.java)

Test-scope helper of Ticket 47 (implementation plan 8.2): a map from each `table.column` that points at a User to its `Treatment` on completion, read from `db.changelog-master.yaml` (43 foreign keys to `users(id)`; no `*user_id` column lacks one).

- `DELETED` (5): `saved_address_changes`, `saved_addresses`, `cart_lines`, `cart_merges` and `current_password_attempt_limits`, all `user_id`.
- `REVOKED` (2): `user_sessions.user_id`, `account_recovery_checks.target_user_id`.
- `ACCOUNT` (1): `user_roles.user_id`. `TRANSACTION_EVIDENCE` (1): `orders.customer_user_id`.
- `SECURITY_AUDIT` (3): `security_audit_events.subject_user_id`, `admin_profile_access_events.subject_user_id`, `user_role_changes.target_user_id`.
- `STAFF_ACTOR` (31): every actor, creator, updater, decider, recorder, assignee and `staff_bootstrap.super_admin_user_id`.

`columns()`, `columns(Treatment)` and `treatment(String)` read the map; classifying a column twice fails class initialisation. `AccountClosureCompletionRetentionIT` compares it with the catalog, so a column added by a later ticket must be classified here.
