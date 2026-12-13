# `revisionSupport.test.ts`

Source: [`../../tests/revisionSupport.test.ts`](../../tests/revisionSupport.test.ts)

**U-T1**, unit checks of `browser/revisionSupport.ts` (16 tests): the copy keys exist in `messages/en.json`, `expectedRevisedTotals` (placed, reduced, removed, no rounding, mismatched list), the route and body, the note bound, `revisionLines`, `takaPattern`, the SQL readers (bad Tracking Numbers rejected with `execFileSync` mocked, rows and integers read) and `isRevisionRequest`. Needs `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433`. Two cases ("finds every messages/en.json key" and the copy-dependent patterns) are red until the Ticket 39 `en.json` keys exist. Written test-first on 2026-12-13.
