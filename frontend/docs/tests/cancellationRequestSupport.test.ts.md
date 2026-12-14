# `cancellationRequestSupport.test.ts`

Source: [`../../tests/cancellationRequestSupport.test.ts`](../../tests/cancellationRequestSupport.test.ts)

Unit tests (U-T1) for [`cancellationRequestSupport.ts`](browser/cancellationRequestSupport.ts.md): the namespaces read, every `messages/en.json` key (red until the Ticket 43 copy exists), the two routes and exact bodies, distinct synthetic notes inside 500 units, the card line, the C1 fixture (request between `assignments` and `guestAccess`, the open and closed outcomes, the flags, `REQUESTED` with no new customer key, the command bodies), `shapeDifferences` (accepts a different value, refuses a missing, extra, reordered or retyped key), the forbidden-key scan, the SQL reader (refuses a bad Tracking Number before any SQL, reads through the schema and Tracking Number, notes oldest first, empty and `null` output) and the two matchers (exact path, method and API origin, never each other) with the call counters. `child_process` is mocked and the schema, host and port are stubbed. Needs `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433` like the other SQL-reader tests.

Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../ticket-43-e2e.md)).
