# `tests/deliveryOutcomeSupport.test.ts`

Source: [source](../../tests/deliveryOutcomeSupport.test.ts).

Unit checks (15 tests) of [`browser/deliveryOutcomeSupport.ts`](browser/deliveryOutcomeSupport.ts.md) for Ticket 41: routes and copy; the tracker states per status and `outcomeKeysIn`; `expectOutcomeItem` acceptance and drift cases; the API client's request bodies; the SQL readers' text and parsing (`node:child_process` mocked; `TEST_DB_HOST`/`TEST_DB_PORT` set) and their input checks; the request matchers and waiters. Written test-first on 2026-12-10.

Ticket 43 (written test-first on 2026-12-14): item literals carry `cancellationRequested: false`.
