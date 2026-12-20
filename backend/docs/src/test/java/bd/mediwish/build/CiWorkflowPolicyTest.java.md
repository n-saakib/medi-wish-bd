# `CiWorkflowPolicyTest.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java)

## Purpose

Regression unit tests for the test-only CI policy seam ([`CiWorkflowPolicy`](CiWorkflowPolicy.java.md)). Each rule has a test that reads the real workflow, composite action and build inputs from the repository, relative to Maven's backend module, and expects no violation. Each rule also rejects a defective input: the original rules a small in-memory fixture parsed with SnakeYAML `SafeConstructor` and duplicate-key rejection, and the runtime-contract rules (`DATABASE_PORT`, `TEST_DB_ACTION`, `MIGRATION_START`, `API_SMOKE`, `BROWSER_COMMAND`) a mutated copy of the real files. `replacing(from, to)` fails when its target text is absent, so a mutation can never silently do nothing. No database or application startup is needed.

Additional cases cover inverted and broader migration conditions, npm install, ignored failures, property-resolved dependency snapshots, the allowed project snapshot, malformed wrapper checksums, a Node version below the supported floor, Bash pipeline behavior, the permitted base SHA expression, scalar job write-all permissions, per-secret masking before export or other use (including a late second secret), the 360-minute timeout cap and the one allowed step `env` key.

Mutation tests are named for what they break, because the acceptance harness matches failures by test name: `servicePortOffTestClusterIsRejected`, `testDbWithoutTrigramExtensionIsRejected`, `ownRoleTrueForHarnessJobsIsRejected` (own-role true), `migrationStartWithoutApplicationEnvironmentIsRejected`, `smokeWithoutHarnessIsRejected`, `smokeWithoutSkipGuardIsRejected`, `browserWithoutSweepRunIsRejected`, `browserDirectPlaywrightIsRejected` and `timeoutOverCapIsRejected`. `migrationStartWithRemovedMfaKeyIsRejected` adds only a variable named `APP_AUTH_MFA_SECRET_KEY` with a neutral value, so the key name alone must trip the rule, and `browserThirdDirectPlaywrightStepIsRejectedOnItsOwn` keeps both wrapper steps and adds a third `npx playwright test` step, asserting that the direct-Playwright violation is the only one. `harnessLineMatchesDocumentedCommand` keeps the policy's harness line equal to the command documented in `frontend/docs/tests/browser/testApi.ts.md`.

## Verification

Run from `backend/`: `.\mvnw.cmd -o -B -ntp "-Dtest=CiWorkflowPolicyTest" "-Dsurefire.failIfNoSpecifiedTests=false" test`. No GitHub execution is claimed; archive regressions reject exact PostgreSQL client pins backed only by the live repository and accept the historical archive, without executing APT.
