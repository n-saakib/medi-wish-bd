# `accountHelpers.test.ts`

Source: [`../../tests/accountHelpers.test.ts`](../../tests/accountHelpers.test.ts)

Unit checks of the account browser helpers whose failure would let a defect or a leak pass, with no browser, API or PostgreSQL (`node:child_process` is mocked; the run schema and loopback database variables are stubbed, so `TEST_DB_HOST` and `TEST_DB_PORT` are set as for the other SQL-reader tests). One top-level `describe` per helper, so a helper's block can be deleted with the helper:

- [`accountClosureSupport.ts`](browser/accountClosureSupport.ts.md): `microInstant` tells a one-microsecond difference apart and refuses a non-UTC value; `countClosureCalls` leaves a `401` retry out; the id-keyed readers refuse a non-UUID before any SQL and the outbox count refuses a non-numeric answer; `removedData` names every table completion empties and tests the pseudonym; `retainedEvidence` refuses an empty Order set unless `allowEmpty` and reads every evidence table, leaving skipped Orders out.
- [`accountRecoverySupport.ts`](browser/accountRecoverySupport.ts.md): the displayed code form and the recovery routes; loose copy, time and chip patterns; the SQL readers (run schema, missing projection or fingerprint); `recordPage` against a stub page (API calls without secrets, console lines, main-frame URLs, pending body reads); the recorded call filters; `loseFirstResponse`, `holdNext` and `storedText`.
- [`addressSupport.ts`](browser/addressSupport.ts.md): `expectAddressBook` accepts null labels and Java-preserved spacing characters and refuses an empty, missing, untrimmed, double-spaced or control-character field; the guarded readers keep every own address and change column.
- [`adminProfileSupport.ts`](browser/adminProfileSupport.ts.md): a non-UUID subject id is refused before any SQL.
- [`bodyReads.ts`](browser/bodyReads.ts.md): a body of the current page is never given up; one left behind by a navigation is, after five seconds; an unread body is reported by method, masked path and status, and a scan that reads it fails; `goto`, `reload`, `goBack` and `goForward` read the answers first and leave after two seconds when a request is never answered; `readAnswerCopies` reads one copy of each API answer and gives the app the answer itself, and is installed before a new document opens.

Run with `npx vitest run --project unit tests/accountHelpers.test.ts`. The closure units were written test-first ([`ticket-46-e2e.md`](../ticket-46-e2e.md), [`ticket-47-e2e.md`](../ticket-47-e2e.md)).
