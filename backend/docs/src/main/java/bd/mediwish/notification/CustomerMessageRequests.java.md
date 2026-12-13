# `CustomerMessageRequests.java`

Source: [`src/main/java/bd/mediwish/notification/CustomerMessageRequests.java`](../../../../../../../src/main/java/bd/mediwish/notification/CustomerMessageRequests.java)

Ticket 52 input parsing for [`StaffCustomerMessagesController`](StaffCustomerMessagesController.java.md), local to the `notification` package (the `order` parsers are package-private).

- `orderId(raw)`: the Ticket 33 rule, a lower-case canonical UUID; anything else throws `OrderNotFoundException`, the same `404` as the staff detail.
- `followUp(body)` (amended 2026-12-10 after Ticket 41): exactly `{"messages":[{"event":"…","channel":"…","occurrence":n}, …]}`, an array of 1 to `MAX_MESSAGES` (200) objects with exactly `event`, `channel` and `occurrence`; `event` and `channel` JSON strings naming a `NotificationEventType` (seven types) and `NotificationChannel` constant (parsed with those enums, so there is no second list of types), `occurrence` a JSON integer from 1 to `MAX_OCCURRENCE` (200; a string, `1.0`, `1.5`, boolean, `null` or a value beyond `int` is refused), no triple repeated (one event and channel with two occurrences is two triples). Anything else (missing or extra keys, the old pair body, empty or oversized array, `null`, lower case, unknown types, non-object items) throws `InvalidRequestException` (`400 INVALID_REQUEST`, nothing echoed). Returns the `MessageKey`s in request order.
- A repeated key inside one item follows Jackson's default through the shared mapper (the last value wins), as in the sibling staff commands; this is observed and pinned by a unit test, not a guarantee, and the shared mapper configuration is unchanged.
- The constants carry their derivation (plan 4.2, D14): one triple is at most 69 bytes, so 200 triples with their 199 commas and the envelope are 14 014 bytes (the plan's 14 015 counted a trailing comma), inside the shared 16 KiB command body limit, and the largest Order (397 items) takes two requests; Ticket 41's 200 History entries allow at most 99 events of one type, so 200 is a safe `occurrence` ceiling.

Unit test: [`CustomerMessageRequestsTest`](../../../../../test/java/bd/mediwish/notification/CustomerMessageRequestsTest.java.md).

Ticket 39: the `MAX_MESSAGES` comment now counts three follow-up requests (200 + 200 + 37) for the 437-item read bound (397 plus 20 revisions of two messages each). No code change.
