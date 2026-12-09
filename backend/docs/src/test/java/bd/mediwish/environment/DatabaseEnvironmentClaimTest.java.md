# `DatabaseEnvironmentClaimTest.java`

Source: [`src/test/java/bd/mediwish/environment/DatabaseEnvironmentClaimTest.java`](../../../../../../../src/test/java/bd/mediwish/environment/DatabaseEnvironmentClaimTest.java)

Ticket 54 U-54-03 (surefire). The pure ownership decision of [`DatabaseEnvironmentClaim`](../../../../../main/java/bd/mediwish/environment/DatabaseEnvironmentClaim.java.md): `requireOwned` accepts the own identity and refuses the other one, an unknown or differently cased value, and `null` with `RULE` (pinned literally here once); `LOCK_CLASS` is pinned to `54`. Table creation, the insert and the advisory lock are real-SQL behavior proven by the PostgreSQL integration tests, not mocked.
