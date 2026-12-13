# `tests/codCollectionSupport.test.ts`

Source: [source](../../tests/codCollectionSupport.test.ts).

Unit checks (19 tests) of [`browser/codCollectionSupport.ts`](browser/codCollectionSupport.ts.md) for Ticket 42: routes, copy, tab order and synthetic text; the record and void request-body checkers (exact keys, amount, time form, note); the money and Dhaka clock helpers; `collectedExpectation`; the API client's call shapes; the SQL readers (`node:child_process` mocked; `TEST_DB_HOST`/`TEST_DB_PORT` set) including that no note or reason text is read and that the Tracking Number and schema are checked first; and the request matchers (record against void path). Written test-first on 2026-12-10; not yet run against a server. Ticket 35 (2026-12-13): the `expectPayment` fixture carries the refund keys with the pending excess request its excess opens.
