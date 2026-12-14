# `DeliveryOutcomeTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeTestApi.java)

Ticket 41 shared IT helper (e2e plan section 5), through the real HTTP API and PostgreSQL only:

- **Bodies:** `versionBody(version)`, `failedBody(version, note)` (contract key order).
- **Commands:** `delivered`, `failed` (assignee), `staffFailed`, `retry`, `returned` (staff), each with a raw-body and a convenience overload.
- **Builders:** `outOrder(kind, customer, staff, assignee)` (ready, then picked up), `failedOrder` (then a failed attempt with `NOTE`), `markFailed(assignee, orderId, note)`, `retried(staff, orderId, person)`; each asserts its end state.
- **Reads:** `outcomeItem(response)` and `expectOutcomeItem(item)` (Ticket 40's item check with the outcome statuses and `previousAttempt` exactly `{at, note}` or `null`); `statusEvents`/`statusNotes` (status rows with actor, note, version, request id); `dispatchedSnapshot`; `events(orderId, type)`; `catalogFingerprint` (catalog rows plus any stock-bearing table); `written` (Ticket 40's).

Notes are compared by equality or length only and are never printed.

Ticket 43 (test-first): `expectOutcomeItem` requires `cancellationRequested` to be `false` whenever the status is not `OUT_FOR_DELIVERY`.
