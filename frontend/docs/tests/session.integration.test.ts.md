# `tests/session.integration.test.ts`

Source: [`../../tests/session.integration.test.ts`](../../tests/session.integration.test.ts)

## Purpose

Checks the frontend's own session, profile, saved-address, closure and Admin profile clients against the running backend with synthetic Users. It adds rows to the test database; run it only against a test backend.

## Cases covered

- `story 06`: a Customer's password sign-in succeeds on its own, is reported as a non-staff session (which the browser routes to `/account`), and the loaded User is the signed-in one.
- `ticket 11`: the profile is read, saved with a new name and date of birth and read again; a second save at the old version is `409 STALE_UPDATE` and changes nothing.
- `ticket 12`: the address book creates up to three addresses, refuses a fourth (`ADDRESS_BOOK_FULL`), edits the default, removes it and promotes the oldest remaining address. Creates and edits count against the change allowance; removal does not.
- `N-46-01` (harness): a Customer with one open Order asks for closure (`CLOSURE_REQUESTED`, one open item, `no-store`); a new placement is `409 ACCOUNT_CLOSING`.
- `N-47-01` (harness): a Customer with nothing open reads `ACTIVE`, asks for closure and is `CLOSED` at once; signing in is then `401 AUTHENTICATION_FAILED` without echoing the password.
- `ticket 13` (harness): an Admin finds a Customer by username, with no mobile or email in the search answer, and reads their profile with the one saved address.

Harness cases are skipped without `MEDI_WISH_TEST_SCHEMA` and have a 120-second limit. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md); the refusals without a session are in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). The `story 06` case passed there on 2026-09-27, and all six cases on 2026-12-24.
