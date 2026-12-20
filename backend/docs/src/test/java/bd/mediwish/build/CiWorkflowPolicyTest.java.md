# `CiWorkflowPolicyTest.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java)

## Purpose

Regression unit tests for the test-only CI policy seam. Nineteen named tests read the real workflow, composite action and build inputs from the repository, relative to Maven's backend module. Each rule also rejects a defective in-memory fixture parsed with SnakeYAML `SafeConstructor` and duplicate-key rejection. No database or application startup is needed.

Additional cases cover inverted and broader migration conditions, npm install, ignored failures, property-resolved dependency snapshots, the allowed project snapshot, malformed wrapper checksums, a Node version below the supported floor, Bash pipeline behavior, the permitted base SHA expression, scalar job write-all permissions, and per-secret masking before export or other use (including a late second secret). Failures name the relevant rule for the acceptance harness's mutation checks.

## Verification

Run from `backend/`: `./mvnw.cmd -o -B -ntp test -Dtest=CiWorkflowPolicyTest`. The first trigger tracer was verified red then green on 2026-10-04 at `8b6924c` with uncommitted Ticket 55 work. On 2026-10-05, all 56 tests passed on the actual workflow and a fresh candidate clone. Review regressions proved write-all and late-second-secret masking red before their fixes; the masking fixture also proved acceptance check 39 rejects the defect and passes after restoration. No GitHub execution is claimed.

Archive regressions reject exact PostgreSQL client pins backed only by the live repository and accept the historical archive; the real workflow passes the same policy. These tests do not execute APT or establish hosted installation success.
