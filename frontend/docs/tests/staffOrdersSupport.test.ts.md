# Staff Order browser-helper unit tests

Source: [`../../tests/staffOrdersSupport.test.ts`](../../tests/staffOrdersSupport.test.ts)

`tests/staffOrdersSupport.test.ts` checks the Ticket 34 helpers in [`tests/browser/staffOrdersSupport.ts`](browser/staffOrdersSupport.ts.md) whose failure would let a defect or a leak pass, without a running application or PostgreSQL (`node:child_process` is mocked; capture files use a temporary directory):

- **Contract:** sorted key lists with no forbidden key, Ticket 33's internal keys forbidden except `genericName`, routes by Order id, copy templates, and queue queries with only `status` and `page`.
- **`expectQueuePage`:** Placed oldest first and Confirmed/All newest first by instant, id tie-breaks per tab, the tab's status and `totalItems`, and refusals of a wrong page or size, an extra key, a bad item and a nested forbidden key.
- **`expectStaffOrderDetail`:** the plan §4.3 example and a placed Order at version 0; refusals of drift in version, history, review, type, payment, lines or delivery and of a profile or internal key at any depth.
- **Answers:** `expectStaffJson` refuses caching, a cookie and an `XSRF-TOKEN` with a value, and accepts only the expired `XSRF-TOKEN` clearing; `expectStaffError` accepts a stale `409`, a `400` and a `415` without the message check, and refuses a `200`, another code, message or request id, an extra key and a cacheable answer; `expectQueueQuery` accepts only `status` and `page`.
- **API and captures:** the client sends the three routes with exactly `{version}` as JSON; `findInQueue` walks pages and returns null after the last; `signInFor` returns the access token; `newCaptures` lists only complete files added after the baseline.
- **SQL readers:** `statusEvents`, `orderVersion`, `orderEventCounts`, `storedOrderOf` and `acceptedSnapshot` send scoped SQL and check the Tracking Number and schema first.
- **Requests:** the queue, detail and confirm matchers tell the routes apart on the API origin; the waiters skip a `401`.
- **Ticket 27 (2026-12-08):** online copy and meta line, `ONLINE` in the queue and detail checks, and an unknown method refused.

31 tests; run with `npx vitest run --project unit tests/staffOrdersSupport.test.ts` with `TEST_DB_HOST` and `TEST_DB_PORT` set as in the Commands of [`ticket-34-e2e.md`](../ticket-34-e2e.md) (the SQL readers check the target before the mocked `psql`). Written test-first on 2026-12-08.

Ticket 45 adds one test: `expectStaffOrderDetail` requires `guestAccess` for a guest Order and `null` for an account Order, and refuses an account Order with it, a guest Order with `null`, a missing key, an extra key and a version of 0, 1.5 or a string.
