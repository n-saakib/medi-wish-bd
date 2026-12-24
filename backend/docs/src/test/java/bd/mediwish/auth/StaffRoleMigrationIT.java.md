# `StaffRoleMigrationIT.java`

Source: [`src/test/java/bd/mediwish/auth/StaffRoleMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/StaffRoleMigrationIT.java)

## Purpose

Users across the changelog, on run-owned schemas with synthetic rows. Tags: `integration`, `regression`, `migration`.

- **Upgrade of real old rows:** `003` Customers, a signed-in session, every legacy role combination (including none), a bootstrap owner and an audit row are seeded at their own points of the changelog, then the application is started. Each User keeps identity, verifier and highest role with `roles_version` 0 and no role audit; bootstrap, sessions, tokens and audit rows are unchanged; the one case-insensitive email index exists. The old passwords sign in, both preserved refresh cookies rotate, and the owner still reaches the staff profile with exactly ADMIN after a restart. An unknown legacy role halts `011` with nothing changed.
- **One role at commit:** a User without a role, or losing the only one, is refused, also from a session whose search path is only `pg_catalog` (`014`); a second or unknown role is refused.
- **Constraints:** profile, closure, recovery-check, address, address-change (also a repeated id and an unknown User), attempt-limit, admin-access and audit rows, each refused by SQLState and constraint name. A saved address without an id is refused, the maximum lengths and versions are accepted, and only one default per User holds; a second role is refused by `pk_user_roles`.
- **Deleting a User** keeps access events, recovery checks and audit rows without the User, and removes what belongs to the User.

All tests but the first and third share one migrated schema and create their own Users.

## Running it alone

```powershell
.\mvnw.cmd -o test-compile failsafe:integration-test@default failsafe:verify@default "-Dit.test=StaffRoleMigrationIT"
```

## Verification

Ticket 68 (2026-12-23): 8/8 passed on cluster 55433. Also carries the constraint and upgrade cases of the former address, admin profile, account recovery, staff bootstrap, legacy User, profile and account closure migration tests.
