# `CiWorkflowPolicyTest.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicyTest.java)

## Purpose

Regression and security tests for the CI contract ([`CiWorkflowPolicy`](CiWorkflowPolicy.java.md)). They read the committed files relative to Maven's backend module; no database or application startup is needed.

- `realFilesSatisfyEveryRule` is what stops a bad change: no rule reports a violation on the real files, `.github/workflows` holds only `ci.yml` and `release-images.yml`, and `frontend/.npmrc` holds exactly `save-exact=true` and `engine-strict=true`.
- `brokenWorkflowIsRejected` breaks one real file in memory and expects the rule to report that exact message.
- `aMissingCompatibilityClassIsRejected` leaves out each of the two compatibility class files in turn and expects exactly that violation.
- `noTestIsSwitchedOff` reads `backend/src/test/java/**/*.java` and `frontend/tests/**/*.{ts,tsx}` and fails with `path:line: text` on a disabled, skipped, focused, todo, fixme, expected-to-fail or retried test.

## Rows

A row is: behavior (the case name), rule, file, from-text, to-text and the expected violation. Every occurrence of the from-text is replaced, and a from-text that is gone fails the case, so an edit can never silently do nothing. To add one, append an `arguments(...)` entry to `brokenWorkflows`. Keep versions, digests and action SHAs out of the from-text, so that a routine bump does not fail the row. Keep a from-text for `pom.xml`, the wrapper properties or a frontend file within one line, because those are CRLF on Windows. Surefire's XML report numbers the cases; the behavior text appears in the failure message.

The `RELEASE` and `HOSTED` rows are Ticket 57 U-57-02 to U-57-10, U-57-14 and U-57-15. They rely on a release step named `Publish`, on the CI check calling `gh run list`, and on `127.0.0.1:18080:8080`, `image: postgres:18.` and `POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?}` in the hosted compose file.

## Switched-off tests

Conditional skips stay allowed. `fails: true` is reported only in an object that follows a string, as in `it('name', { fails: true }, …)`; elsewhere it is ordinary table data. Data written as `'name', { fails: true }` is reported too; rename the key or pass the object before the string. A retry is reported as a number above zero or as an object whose numeric `count` is above zero; a `count` that follows a nested object or function, or is held in a variable, is not seen. In Java, `@Disabled` after a `/` or `*` on its line is ignored, so that a comment may name it; a real annotation written there, such as `/* why */ @Disabled`, is not seen either. Write `test.skip(condition, reason)` with a condition that does not start with a string or `true`; `if (…) test.skip()` and `ctx.skip('reason')` inside an `if` are reported. The only exemption is test source held in template literals in `browserDiagnostics.test.ts`, where a match directly follows the word `test`; at least one must be seen, which shows that the frontend walk finds something.

## Verification

Run from `backend/`: `.\mvnw.cmd -o -B -ntp "-Dtest=CiWorkflowPolicyTest" "-Dsurefire.failIfNoSpecifiedTests=false" test`. No GitHub execution is claimed.
