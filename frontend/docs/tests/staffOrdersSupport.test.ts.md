# Staff Order browser-helper unit tests

Source: [`../../tests/staffOrdersSupport.test.ts`](../../tests/staffOrdersSupport.test.ts)

`tests/staffOrdersSupport.test.ts` checks the helpers in [`tests/browser/staffOrdersSupport.ts`](browser/staffOrdersSupport.ts.md) whose failure would let a defect or a leak pass, without a running application or PostgreSQL (`node:child_process` is mocked; capture files use a temporary directory):

- **`expectQueuePage`:** every tab's statuses and order (instants compared as times, id tie-breaks), the tab's `totalItems`, and refusals of a wrong page or size, an extra key, a bad item and a nested forbidden key.
- **`expectStaffOrderDetail`:** accepted examples and drift refusals for the base detail, guest access, reviews, dispatch, delivery outcomes, cancellations, revisions and the Cancellation Request; a profile or internal key at any depth (Ticket 33's internal keys except `genericName`).
- **`expectPayment`:** the refund keys, collected and excess amounts, entry states and malformed entries; a collected or excess mismatch never prints an amount.
- **Answers and queries:** private staff answers, the bounded error envelope and the queue query keys.
- **API, captures, SQL readers, matchers and `leadingText`:** the tab walk, new capture files, the version and outbox readers with their Tracking Number and schema guards, the route matchers and the summary label pattern.

Run with `npx vitest run --project unit tests/staffOrdersSupport.test.ts` with `TEST_DB_HOST` and `TEST_DB_PORT` set as in the Commands of [`ticket-34-e2e.md`](../ticket-34-e2e.md).
