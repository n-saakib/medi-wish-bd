# `CustomerMessageViewsTest.java`

Source: [`src/test/java/bd/mediwish/notification/CustomerMessageViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/CustomerMessageViewsTest.java)

Ticket 52 U1 for [`CustomerMessageViews`](../../../../../main/java/bd/mediwish/notification/CustomerMessageViews.java.md): every state with every `OutcomeCode`, `null` and an unrecognised outcome maps to one staff status and reason; whole-item rows cover a queued event, a row without a channel (its stored state and attempts do not count), a follow-up with a username, one by a deleted account, none, and an `occurrence` of 201 kept unclamped. Ordering and numbering are SQL and covered by `NotificationFailureViewIT`. 2 tests.
