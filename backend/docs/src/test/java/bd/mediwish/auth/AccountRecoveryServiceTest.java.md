# `AccountRecoveryServiceTest.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryServiceTest.java)

Mockito unit tests of `AccountRecoveryService` with a fixed clock and a real `SecureRandom`.

| Area | Plan id | Proves |
| --- | --- | --- |
| `NOT_VERIFIED` | U1-06 | Confirms the Admin password, writes a row with no code and leaves the earlier live code alone. |
| `VERIFIED` | U1-07 | `endLiveCodes` runs before the insert; only the hash is stored; `CheckCommand`/`CheckResult` `toString()` hide the password and code. |
| replay and conflicts | U1-08 | The same command replays without a code or write; a changed method, outcome, target or actor is `RecoveryCommandConflictException`. |
| password and refusals | U1-09 | For either outcome, a wrong Admin password or an exhausted window (`429`) looks up no replay and writes nothing; Moderator, Admin, Delivery Person and self targets are refused before the password is checked. Inactive session (checked before the target's existence), non-Admin, missing target and missing actor are refused. |
| overview | — | Pending expiry only for a usable code; `SELF` and `NOT_CUSTOMER` eligibility; a non-Admin is denied; history rows map field for field (null actor kept); unknown target `404`. |
| completion | U1-10 | The right code changes only the password hash (`ACTIVE` and `CLOSURE_REQUESTED` states stay), ends the code, revokes every session and audits; the password is encoded before any lock. The first wrong code is counted, audited and committed; the fifth also voids the code. An expired code is ended without counting and committed. Unknown username, non-Customer, closed Customer and code-less Customer get the same `RecoveryCodeInvalidException` with no audit, revocation or password change. |

Ticket 47 (U-B7, D10): the overview and a check for a `CLOSED` target answer `UserNotFoundException` (`404 USER_NOT_FOUND`) before the Admin's password is checked and with nothing written; a closing target is still served; completion never reads a `CLOSED` or non-Customer account's code. The second barrier, `replacePasswordHash` on a closed user, is proved in [`UserTest`](../user/UserTest.java.md).
