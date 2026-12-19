# `accountClosureSupport.test.ts`

Source: [`../../tests/accountClosureSupport.test.ts`](../../tests/accountClosureSupport.test.ts)

Unit tests (U-T1) for [`accountClosureSupport.ts`](browser/accountClosureSupport.ts.md): the namespaces read, every `messages/en.json` key (red until the Ticket 46 copy exists), the route and page names, the exact one-key body and bounds, the sorted view and error keys, `microInstant` (pads and trims to six digits, tells a one-microsecond difference apart, refuses a non-UTC value), the SQL readers (refuse an unsafe username before any SQL, read through the schema and username, no row is an error, empty audit output is an empty count) and the two matchers with `countClosureCalls` (exact path, method and API origin; a `401` retry is not counted). `child_process` is mocked and the schema, host and port are stubbed. Needs `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433` like the other SQL-reader tests.

Written test-first on 2026-12-16 ([`ticket-46-e2e.md`](../ticket-46-e2e.md)).

## Ticket 47: completion helpers

New units cover the `deletion` key and its text by count, the `home`/`signIn` keys, `CLOSED` in `closureStates`, id-keyed readers refusing a non-UUID before any SQL, the schema prefix and `'<id>'::uuid` form (never a username filter), `removedData`'s tables, `completionAudits`, and the `retainedEvidence` guards (empty set refused unless `allowEmpty`, `skip` validation, deliveries only when asked). On 2026-12-19, 40 passed and 2 are red until `closure.deletion` and `home.accountClosed` exist in `messages/en.json` (the deletion text by count and the copy-key scan). Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).
