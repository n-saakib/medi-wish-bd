# Account recovery browser-helper unit tests

Source: [`../../tests/accountRecoverySupport.test.ts`](../../tests/accountRecoverySupport.test.ts)

`tests/accountRecoverySupport.test.ts` checks the Ticket 07 [browser helpers](browser/accountRecoverySupport.ts.md) whose failure would silently weaken the specs, without a browser, the API or PostgreSQL (`node:child_process` is mocked; the test schema and loopback cluster variables are stubbed per case):

- `codePattern` accepts only the displayed `XXXX-XXXX-XXXX` form (no lower case, I, L, O, U, missing dashes or wrong length); the key lists are sorted; `isRecoveryRoute` names only the three recovery routes; `uuidPattern` accepts only a whole UUID.
- `looseCopy` matches copy inside longer text with either apostrophe and treats punctuation literally; `anyTimeCopy` and `chipPattern` match their template at any time but need the time and the surrounding words; `otherCode` makes well-formed codes other than the given one; `newPassword` stays inside 6 to 30 characters and differs per call.
- `recordCheck` sends exactly `commandId`, `method`, `outcome` and `password`, with a new UUID unless one is given; `recoveryOverview` is a `GET`; `completeRecovery` posts exactly the three fields to the absolute completion URL.
- The SQL readers target this run's schema, filter by target username or captured ids, expire a code inside the verified-row constraint, return null or throw when nothing matches, and refuse unsafe schemas, usernames and ids before any SQL; `recordTablesText` reads both record tables in this run's schema.
- `recordPage`, driven by a stub page: preflights and non-API requests are left out; the check `POST` keeps only its `commandId` (never the password); a `401` entry, an unanswered request (`status: null`), a URL query (`query`) and a failing body read (empty `text`) are recorded; `settled()` also awaits reads that start while it waits; only main-frame navigations reach `urls`.
- `checkPosts` and `completionPosts` leave `401` entries out and `checkPosts` filters by User; `lastIssuedCode` returns the newest issued code, per User, and fails without printing when none was issued.
- `loseFirstResponse` with stub routes passes a `401` through, aborts the first other answer, delivers later ones and returns the server answers; `holdNext` holds one match until released (continue or fail) and lets later ones through; `storedText` joins storage and cookies.

28 tests; run with `npx vitest run --project unit tests/accountRecoverySupport.test.ts`. Written on 2026-12-06 before the feature exists.
