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

26 tests; run with `npx vitest run --project unit tests/staffOrdersSupport.test.ts` with `TEST_DB_HOST` and `TEST_DB_PORT` set as in the Commands of [`ticket-34-e2e.md`](../ticket-34-e2e.md) (the SQL readers check the target before the mocked `psql`). Written test-first on 2026-12-08.

Ticket 45 adds one test: `expectStaffOrderDetail` requires `guestAccess` for a guest Order and `null` for an account Order, and refuses an account Order with it, a guest Order with `null`, a missing key, an extra key and a version of 0, 1.5 or a string.

Ticket 37 (written test-first on 2026-12-09) brings the file to 34 tests: the example detail carries `reviews: []`; new tests cover the approve and reject routes and copy, the queue filters and review states, the Review query, Cancelled and Approved items in the All and Placed tabs, the Review tab's oldest-first order and its refusals (a non-pending or Cancelled item, a newest-first page), `expectQueueQuery` with `review=PENDING` (and its refusal with `status`), matchers that skip the approve and reject routes, and a describe block for `expectStaffOrderDetail` with reviews: an approval, a rejection with its cancellation, the default version and an override, and 19 drift cases (a missing `reviews` key or an extra entry key, an unknown decision, an approval with a reason, revision 0, a non-UTC time or one before the placement, `APPROVED` without an approval, a rejection with no, a blank or a 501-unit reason, a rejection without its cancellation or with a cancellation by another actor or at another time, a rejection not last, entries out of order, `CANCELLED` before `CONFIRMED`, a cancelled Order still pending, and a decision on an Order that needs none). Bad statuses in the older cases use `SHIPPED` and `ON_HOLD`, since `CANCELLED` is now valid.

Ticket 40 (written test-first on 2026-12-09) brings the file to 38 tests: the example detail carries `deliveryPerson: null` and `assignments: []`; new rows cover the Ready tab's filter, order and query (`READY_FOR_DELIVERY` accepted, `OUT_FOR_DELIVERY` refused), the Review tab accepting a Ready item and refusing an Out one, and a describe block for `expectStaffOrderDetail` with dispatch: ready, reassigned (including an earlier assignee deleted as `null`), out and cancelled-from-ready Orders, plus drift cases.

Ticket 41 (written test-first on 2026-12-10): fixtures carry `note: null` on history entries; a "Ticket 41" describe adds four tests for the Failed delivery filter and the Delivered, Failed and Returned paths with notes, plus drift cases; the contract expectations list the new statuses and `historyEntryKeys`. The file holds 42 tests.

Ticket 52 (2026-12-10): two more tests (40 on its own branch, 44 with Ticket 41's); rows cover the Failed messages copy, `queueQuery('MESSAGES')`, `expectQueueQuery` with `messages` (good and bad), a mixed-status Failed messages page and a `findInQueue` walk.

Ticket 42 (test scaffolding): a `leadingText` describe adds three tests: "Payment", "PaymentCOD · collected" and "Payment COD · not collected" match; "Payments", "Delivery details" and "COD · collected" do not; regular-expression characters in the name are escaped. The file holds 45 tests.

Ticket 42 (written test-first on 2026-12-10): the detail fixture carries the C4 payment (`payable`, `collected`, `excess`, `collections: []`); the contract expectations pin `queueFilters` with Cash to record, its tab, caption, empty and payment copy and the `collection=DUE` query; drift rows cover a collected payment without its entry, a payable that is not the total and the old two-key payment; new tests cover the Cash to record tab (Delivered only, oldest first), `expectQueueQuery` with `collection=DUE` (and its refusals) and a describe block for `expectPayment` (key order, nothing collected, one active entry, the excess, the state, a voided entry and a re-record, malformed entries, `minorUnits` and the hand-off from `expectStaffOrderDetail`), and a failure that names the field without printing an amount. The file holds 56 tests on the Ticket 42 branch and 58 after the merge with Ticket 52.
Ticket 38 (written test-first on 2026-12-13): history fixtures carry `byCustomer: false` and staff `CANCELLED` entries a note; a new block checks customer and staff cancellation entries and refuses a `byCustomer` entry with an actor or note.

Ticket 39 (written test-first on 2026-12-13): cases for the revision keys, `expectRevisions` and `DetailExpectation.revised`.

Ticket 35 (written test-first on 2026-12-13): pinned lists gain `REFUNDS` (tab, caption, empty text, `refund=PENDING` query, queue page) and the `expectPayment` fixtures carry the refund keys: one test covers their order and the given check, one the no-request default (including the pending excess request and a refused withdrawn one). The file holds 59 tests.

Ticket 36 (written test-first on 2026-12-14): pinned lists gain `REFUNDS_TO_SEND` (tab, caption, `refund=APPROVED` query and its refusals). The file holds 62 tests.

Ticket 43 (written test-first on 2026-12-14): item and detail literals carry `cancellationRequested` and `cancellationRequest`; four tests cover the key positions and queue flag, an open request with notes and the derived version, the outcomes and Out to Returned needing a request, and the refusal matrix.
