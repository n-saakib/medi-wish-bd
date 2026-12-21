# `tests/dispatchSupport.test.ts`

Source: [source](../../tests/dispatchSupport.test.ts).

Unit checks (15 tests) of [`browser/dispatchSupport.ts`](browser/dispatchSupport.ts.md) for Ticket 40: routes, copy, `cashPattern`, forbidden keys, `deliveryUsername`; `expectDeliveryItem`, `expectDeliveryPage`, `expectDeliveryPeople` and `expectDeliveryQuery` acceptance and drift cases; the API client's request bodies; the SQL readers' text and parsing (`node:child_process` mocked; `TEST_DB_HOST`/`TEST_DB_PORT` set) and their input checks; the request matchers and `401`-skipping waits. Written test-first on 2026-12-09.

Ticket 41 (written test-first on 2026-12-10): the fixture carries `previousAttempt: null`; new rows cover the "To deliver" copy, `previousAttempt` acceptance and drift cases, and the Delivered and Failed delivery statuses accepted only when passed (16 tests).

The username case also requires a later `deliveryUsername()` to sort before an earlier one (the picker lists only 200).

Ticket 39 (written test-first on 2026-12-13): cases for `DeliveryExpectation.revised` and the widened `openDispatchDetail` options.

Ticket 43 (written test-first on 2026-12-14): item literals carry `cancellationRequested`; one test covers the flag position, type and Out-only rule.
