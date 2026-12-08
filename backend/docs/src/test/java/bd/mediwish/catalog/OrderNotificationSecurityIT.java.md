# `OrderNotificationSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationSecurityIT.java)

Ticket 26 IT-26-06 (tags `integration`, `security`), the single owner of the status route's denied paths, input refusals, AC5 and secret hygiene. 4 tests:

- **Roles and sessions:** anonymous and revoked sessions → `401`; Customer and DeliveryPerson → `403`; Moderator and Admin read the same body; a demoted Moderator → `403`; a lower-case Tracking Number reads the same.
- **Input abuse:** malformed, wrongly typed, extra-key and unknown-format bodies → `400 INVALID_REQUEST` echoing nothing; over 16 KiB → `400` before authentication; non-JSON → `415`; an unknown Tracking Number → `404` without echo; `GET`/`PUT`/`DELETE` are never `200`.
- **AC5:** the only notification route is `POST /api/staff/orders/notification-status`; the profile has no notification key; `NotificationProperties` has exactly `provider`, `captureDirectory`, `workerEnabled`, `pollInterval`, `lease`, `providerTimeout`, `maxAttempts`, `retryBase`, `batchSize` (no disable switch).
- **Logs, tables, bodies:** success, `REJECT`, `UNKNOWN` (then resent) and `NO_RECIPIENT` paths run; the rejected SMS is asserted `FAILED/REJECTED` and the unknown Order's SMS has two calls, so the scan covers those paths. Captured output (with a positive control) omits the password forms, guest binding, Tracking Numbers, mobiles (also `880…`), email, message texts and subjects; no table holds the password or binding; status bodies omit mobile, email, dedupe keys, internal ids and texts.
