# `CustomerMessageViewsTest.java`

Source: [`src/test/java/bd/mediwish/notification/CustomerMessageViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CustomerMessageViewsTest.java)

Ticket 52 U1 for [`CustomerMessageViews`](../../../../../main/java/bd/mediwish/notification/CustomerMessageViews.java.md): every state × every `OutcomeCode`, `null` and an unrecognised outcome maps to one staff status and reason (plan 4.3, including `LOCAL_FAILURE` → `NOT_SENT` and `PROVIDER_UNAVAILABLE` → `RETRIES_USED`); a queued event is one `PENDING` item with no channel and 0 attempts; `followedUp` with a username, with `null` for a deleted account, and absent when not followed up; `totalItems` equals the item count. Ordering is SQL and covered by `NotificationFailureViewIT`. 4 tests.
