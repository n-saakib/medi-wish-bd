# `NotificationTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationTestApiTest.java)

Ticket 52 unit test of the pure parts of the [`NotificationTestApi`](NotificationTestApi.java.md) extensions, without an application (untagged). 16 tests:

- **Drive loop** over a `FakeDriver` (the `Driver` seam): the old signature drives `ORDER_PLACED`; a retrying delivery is driven at each due time and not earlier; the event overload reads the named event; a call for another delivery on the channel fails the drive; only calls after the start index are checked; the other channel's script is ignored.
- **Triggers:** trigger events are whitelisted and unsafe table names refused.
- **Failed list:** `findAffected` stops at the last page and at an empty page.
- **Seeds:** `seedTarget` follows the delivery shape constraint and refuses impossible shapes.
- **Occurrences** (amended 2026-12-10 after Ticket 41): the occurrence overload of `driveToTerminal` reads that occurrence; the forms without an occurrence refuse a repeated event type.
- **Helpers:** `triples` builds the follow-up body in order (`EVENT/CHANNEL#n`, bare means 1; keys `event`, `channel`, `occurrence`) and refuses malformed names; `Window` rounds to microseconds.
