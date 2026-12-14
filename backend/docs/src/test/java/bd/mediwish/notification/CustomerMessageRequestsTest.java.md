# `CustomerMessageRequestsTest.java`

Source: [`src/test/java/bd/mediwish/notification/CustomerMessageRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CustomerMessageRequestsTest.java)

Ticket 52 U1 for [`CustomerMessageRequests`](../../../../../main/java/bd/mediwish/notification/CustomerMessageRequests.java.md) (amended 2026-12-10 after Ticket 41): the Ticket 33 id rule (upper case, braces, unhyphenated, short, empty and `null` are not found); one triple, all seven event types on both channels, 200 triples, occurrences 1 and 200 and one event and channel with two occurrences are accepted in request order, keys in any order; `MAX_MESSAGES` and `MAX_OCCURRENCE` are 200. Missing `messages`, extra root or item keys, the old pair body, empty or 201-item arrays, duplicate triples, unknown or lower-case enums, `occurrence` 0, −1, 201, `"1"`, `1.0`, `1.5`, `1e0`, `1E2`, `true`, `null`, beyond `int`, an array or an object, non-object items and roots are `InvalidRequestException`. A repeated `occurrence` key in one item keeps the last value (`0` then `2` is accepted as 2; `2` then `0` is refused), pinned as Jackson's observed default like the sibling commands. The largest 200-triple body is exactly the fixture's 14 014 bytes, inside the 16 KiB limit; the 397-item read bound is recomputed from `ChannelRule` and the fixture's 200 History entries. 7 tests.

Ticket 38: every event type, now eight with `ORDER_CANCELLED`, is accepted in a follow-up body.

Ticket 39: nine event types; the recomputed read bound adds 20 `ORDER_REVISED` notices on each channel and equals 437, the fixture value.

Ticket 35: with the three refund types the event list has eleven types (`hasSize(11)`).

Ticket 36 U-B8: the enum has twelve types (`REFUND_COMPLETED` added), so the accept-every-event-and-channel row builds twelve times two triples.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the enum has thirteen types (`hasSize(13)`), so the accept-every-event-and-channel row builds thirteen times two triples.
