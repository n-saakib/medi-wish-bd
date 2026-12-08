# `NotificationStatusController.java`

Source: [`src/main/java/bd/mediwish/notification/NotificationStatusController.java`](../../../../../../../src/main/java/bd/mediwish/notification/NotificationStatusController.java)

`POST /api/staff/orders/notification-status` (Admin and Moderator; Bearer, CSRF-exempt, 16 KiB body limit, see [`SecurityConfiguration`](../web/SecurityConfiguration.java.md#ticket-26-notification-status)). The body must be a JSON object with exactly `trackingNumber`, an ASCII-only string (any non-ASCII character is refused before upper-casing, so `ſ` or `ß` cannot fold into `S`/`SS`) that is stripped and upper-cased and then matches `^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`; anything else is `400 INVALID_REQUEST` without echo, a non-JSON body `415`. The Tracking Number stays out of the URL.

One read-only `READ_COMMITTED` statement answers:

```json
{"events":[{"type":"ORDER_PLACED","state":"PROCESSED","createdAt":"2026-12-07T10:00:00.010Z",
  "deliveries":[{"channel":"SMS","state":"SENT","attempts":1,"outcome":null,"nextAttemptAt":null,
                 "updatedAt":"2026-12-07T10:00:05.123456Z"}]}]}
```

`project` groups the rows by event (in row order) and builds each event once; an event without delivery rows is `QUEUED`, else `PROCESSED`; deliveries are SMS then EMAIL. The `Event`/`Delivery` records hold `Instant` times, which Jackson writes as ISO-8601 UTC strings; record component order fixes the key order shown above. No recipient, text, dedupe key or id is returned. An unknown Tracking Number is `404 NOT_FOUND` (`OrderNotFoundException`). Unit test: [`NotificationStatusControllerTest`](../../../../../test/java/bd/mediwish/notification/NotificationStatusControllerTest.java.md).
