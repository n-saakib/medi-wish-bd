# `NotificationTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationTestApi.java)

Shared Ticket 26 IT helper over [`CheckoutApi`](CheckoutApi.java.md). It holds no worker or provider reference, so every call reaches the current application context after a restart.

| Area | Members |
| --- | --- |
| Time and the worker | `t0()` (micro-truncated now); `properties()` (`NotificationProperties` bean); `backoff(n)` from `retry-base` and the public `DeliveryPolicy.BACKOFF_FACTOR`/`MAX_BACKOFF`; `afterLease(claimedAt)`; `runOnce(now)` on `NotificationWorker`; `driveToTerminal` (a pass at each due time, proving no early resend one second before); `drain()` (passes far ahead until no unfanned event or open delivery remains, so later cases never meet earlier rows). |
| Orders and Customers | `guestOrder`, `guestOrders(n)`, `accountOrder` through the real checkout routes, returning `Placed` (Tracking Number, total, guest password, mobile, body, order rows); `replay`; `assertOrderKept` (rows, `PLACED`, one delivery per channel, empty cart, replay adds no row); `rowCounts`; `customer(withEmail)` and `changeContacts` through the auth and profile routes. |
| Status route | `statusResponse`, `status` and `statusBody` (exact 3.1 key sets, no Tracking Number echo), `event` (the only event, which must be `ORDER_PLACED`) and `event(status, type)` (Ticket 34: the one event of a type), `channels`, `delivery`, `instant`. |
| Stored deliveries | `deliveries(db, tracking)` and `delivery(tracking, channel)` read the `ORDER_PLACED` event; Ticket 34 adds `deliveries(db, tracking, eventType)` and `delivery(tracking, eventType, channel)`, since a confirmed account Order has two `EMAIL` deliveries; `deliveryRow(key)` by SQL. `drain()` counts unfanned events of both known types. |
| Capture files | `captured(directory, channel, key)`: parses `<CHANNEL>-<dedupeKey>-<uuid>.json` files of one key. |
| Processes and failures | `secondProcess(overrides)` and `process(...)` on the same schema; `withRollbackTrigger(marker)` and `withFailingTrigger(table)` (inserts) and `withFailingUpdateTrigger(table)` (updates, added for Ticket 42; after the merge with Ticket 52 it delegates to `withFailingTrigger(table, "UPDATE")`) install a deferred constraint trigger that fails at COMMIT (names validated). |
| Privacy scans | `secretForms(password)`; `tablesContaining(values)` (token-like values only). |
| SQL seeds | `seedOrder`, `seedCustomer`, `signIn`. |

All data is synthetic; no value is logged.

Ticket 37 (V6): `drain()` counts unfanned `ORDER_REJECTED` events as open work too.

Ticket 40 (IT-40-09): `drain()` counts unfanned `ORDER_OUT_FOR_DELIVERY` events as open work too.

Ticket 41: the open-work event-type list adds the three outcome types; `eventDeliveries(tracking, eventType)` returns the deliveries per outbox row (oldest first, SMS first) for the repeatable types; `delivery(tracking, eventType, channel)` stays for once-per-Order types.

Ticket 52 additions:

- **Drive per event.** `driveToTerminal(tracking, eventType, channel, start)` through the `Driver` seam (`runOnce`, `delivery`, `calls`, `maxAttempts`, `backoff`), so the loop is unit-tested in [`IntegrationHelperGuardTest`](IntegrationHelperGuardTest.java.md); every call on the channel must carry the target's dedupe key (`assertOnlyTarget`). The `ORDER_PLACED` signature delegates here.
- **Failing trigger.** `withFailingTrigger(table, events)` with `events` one of `INSERT`, `UPDATE`, `INSERT OR UPDATE` (validated), so reads that write nothing pass.
- **Readers.** `messagesPath`, `followUpPath`; `messagesResponse`/`staffMessages` and `messagesBody` (exactly `{items, totalItems}`, each item `MESSAGE_ITEM_KEYS`, `followedUp` null or `{by, at}`; `FORBIDDEN_MESSAGE_TEXT` lists keys and raw codes no body may carry); `message(body, event, channel)`; `affectedResponse`, `affectedOrders`, `affectedPage` for `?messages=FAILED`; `findAffected` (walks pages via `PageReader`) and `listed`; `followUpResponse`, `followUp` (Bearer only, no CSRF) and `pairs("EVENT/CHANNEL", …)` (replaced by `triples`, below).
- **Fingerprints.** `orderSide(orderId)` (the `orders` row and its lines, history, reviews, assignments, outbox events and guest-password ledgers); `orderId(tracking)`; `deliveryFingerprint(tracking[, withFollowUp])`; `storedFollowUp` returning `FollowUp(by, at)`.
- **Occurrences (amended 2026-12-10 after Ticket 41).** The `Driver` seam reads `events(tracking, type)` and `delivery(tracking, type, occurrence, channel)`; `driveToTerminal`, `delivery`, `storedFollowUp`, `seedOutcome` and `setUpdatedAt` gain occurrence overloads (numbered by `created_at, id` as the read), and the forms without one refuse a repeated type (`singleEvent`). `eventCount`, `assertEventTimesAdvance` (strictly increasing event times for multi-attempt fixtures), `seedAllOutcomes(tracking, state, outcome)` (one guarded `UPDATE` of every delivery, count asserted). `MESSAGE_ITEM_KEYS` adds `occurrence`; `messagesBody` allows 397 items, a positive integer `occurrence` and unique triples; `message(body, event, channel, occurrence)`, `tripleNames`, `openTriples`; `triples("EVENT/CHANNEL#n", …)` replaces `pairs`. `largestOrder(staff, dispatch, outcomes, customer, assignee)` builds Order L through the unedited Ticket 41 routes: 98 failed attempts and retries, 200 History entries, 199 events, 397 `SENT` deliveries.
- **Seeds and time.** `seedTarget` (guarded `SeedTarget` per state and outcome; terminal service-class outcomes default `updated_at` to two hours back, outside Ticket 53's window) and `seedOutcome` on exactly the `SENT` delivery; `setUpdatedAt`; `Window(before, after)` microsecond bounds; `applicationNow()` from the injected `Clock`.
- **Ticket 38.** `drain()`'s open-work check also counts unfanned `ORDER_CANCELLED` events.

Ticket 39 (tests first): `openWork()` counts `ORDER_REVISED` among the event types that hold open work.

Ticket 35 (W21): `openWork()` waits on every event type, listed from `NotificationEventType.values()` through [`NotificationEventTypes`](../notification/NotificationEventTypes.java.md) instead of a hard-coded list, so the refund types are drained too.

Ticket 47 (T5): `withFailingUpdateTrigger(table, UUID rowId)` is the row-scoped sibling of the table-wide update fault: a deferred constraint trigger that fails at COMMIT only for the row whose `id` is `rowId` (a `users` row), so a sweep pass over several accounts fails on one account only (IT-47-05 g, p). The id is a `UUID`, and only the table name is checked by `checkedTable`.

Ticket 56 (IT-56-01): `openWork()` is package-private so [`LaunchRestartIT`](LaunchRestartIT.java.md) can run its own worker loop (and keep the provider record that `drain()` resets).
