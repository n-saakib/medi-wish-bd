# `AccountRecoveryCheckRepository.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryCheckRepository.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryCheckRepository.java)

Package-private Spring Data repository for `account_recovery_checks`.

| Member | Behavior |
| --- | --- |
| `findByCommandId` | The earlier check of a repeated command (replay or `ID_CONFLICT`). |
| `findLiveForTargetForUpdate(targetId)` | `PESSIMISTIC_WRITE` lock on the target's live code (`code_hash is not null`); completion takes it after the User lock. |
| `findLiveForTarget(targetId)` | The same query without a lock, for the read-only overview (PostgreSQL refuses `FOR UPDATE` in a read-only transaction). |
| `endLiveCodes(targetId)` | `@Modifying` bulk `code_hash = null`. A confirmed check runs it **before** saving its row; Hibernate would otherwise flush the insert first and hit `uq_account_recovery_checks_live_code`. |
| `findLatestForTarget(targetId, Pageable)` | `History` projection (check id, time, actor username, method, outcome, completed time), newest first with id tie-break; the actor is left joined so a deleted actor's checks stay listed with a null username. The service caps it at 20. |

No query returns the hash or the wrong-code count to a caller outside the package.
