# `EnvironmentIdentityMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/EnvironmentIdentityMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/EnvironmentIdentityMigrationIT.java)

Ticket 54 M-54-01 for changeset `054-environment-identity` (tags `integration`, `migration`). Direct Liquibase as in `GuestPasswordRegenerationIT`, stopping before 054 by its id.

| Method | Case |
| --- | --- |
| `aFreshMigrationCreatesTheEmptyClaimTable` | An empty schema gets an empty `environment_identity`; `staging`, a second row and a second claim of row 1 are rejected by constraints. |
| `anUpgradeKeepsEveryRowAndLeavesTheTableEmpty` | From `037-manual-order-review` with synthetic users and Orders: every row kept, table empty. |
| `aPre054SchemaIsClaimedOnItsFirstStartAndKeepsItsOwner` (`recovery`) | A pre-054 schema started as `testing` gets 054 and is claimed `testing` with rows kept; with the claim lock held a production start is refused with `RULE` (no lock-wait timeout) and changes nothing; a direct migration of the claimed schema keeps the row. |

Written test-first on 2026-12-09; not yet run.
