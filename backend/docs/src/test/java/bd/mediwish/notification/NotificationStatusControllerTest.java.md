# `NotificationStatusControllerTest.java`

Source: [`src/test/java/bd/mediwish/notification/NotificationStatusControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/NotificationStatusControllerTest.java)

Ticket 26 U-N19 and U-N20 for [`NotificationStatusController`](../../../../../main/java/bd/mediwish/notification/NotificationStatusController.java.md) over `WebTestFixtures.catalogMvc` and a mocked repository. U-N19: empty, malformed, non-object, missing, null, non-string, extra-key and wrong-shape bodies are `400 INVALID_REQUEST` without echo and without a read; `text/plain` is `415`; a value with a non-ASCII character (`ſ`, `ß`, or non-ASCII spaces) is `400` before upper-casing and without a read; a padded lower-case Tracking Number is normalized and read in one read-only `READ_COMMITTED` transaction. U-N20: exact keys in contract order at every level, `PROCESSED` and `QUEUED`, SMS before EMAIL, null `outcome`/`nextAttemptAt`, times written as JSON strings (not numeric timestamps) and compared as parsed `Instant`s (microsecond precision kept), no ids or Tracking Number in the body, `Cache-Control: no-store`; an Order without events gives `{"events":[]}` and an unknown one `404 NOT_FOUND`. 5 tests.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 negative: a Tracking Number with a Bengali digit is still `400 INVALID_REQUEST` on the staff status route and the repository is never called; this route is outside the mapped sites. Passes today.
