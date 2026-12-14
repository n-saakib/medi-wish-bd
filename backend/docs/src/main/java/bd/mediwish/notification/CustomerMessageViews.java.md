# `CustomerMessageViews.java`

Source: [`src/main/java/bd/mediwish/notification/CustomerMessageViews.java`](../../../../../../../src/main/java/bd/mediwish/notification/CustomerMessageViews.java)

Ticket 52 staff view of one Order's customer messages (plan 4.2, 4.3). Records `CustomerMessages(items, totalItems)` (`totalItems` is always the item count, not paged; at most 397 within Ticket 41's 200 History entries), `CustomerMessage(event, channel, occurrence, status, reason, attempts, updatedAt, followedUp)`, `FollowUp(by, at)` and `MessageKey(event, channel, occurrence)`, the triple a follow-up names (amended 2026-12-10 after Ticket 41: `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED` repeat per attempt, so `occurrence` numbers an Order's events of one type from 1 by creation then id; both channels of an event share it, and it is passed through unclamped). Record component order fixes the JSON key order; `Instant`s are written as ISO-8601 UTC.

`classify(state, outcome)` is the one place that turns stored states into staff labels: no row, `PENDING`, `SENDING` → `PENDING` (Sending); `SENT` → `SENT` (accepted by the provider, not delivered); `FAILED` → `FAILED` with reason `NO_CONTACT` (`NO_RECIPIENT`), `REFUSED` (`REJECTED`), `RETRIES_USED` (`PROVIDER_UNAVAILABLE`) or `NOT_SENT` (`LOCAL_FAILURE`, an unknown or a `null` outcome); `UNKNOWN` → `UNCERTAIN` (May not have arrived) whatever its outcome. `FAILED` and `UNCERTAIN` without a follow-up are open (owner OQ3). The `null`/unrecognised branches are defensive (the 026 shape check stores neither) and covered by unit tests only.

`message(event, channel, occurrence, …)` builds an item from a stored row: an event without deliveries (`channel == null`) is `PENDING` with 0 attempts; `followedUp` is `null` until `followed_up_at` is set, and `by` is `null` once the account is deleted. Raw states, outcome codes, recipients, text, dedupe keys, schedules and internal ids are never part of the view. Unit test: [`CustomerMessageViewsTest`](../../../../../test/java/bd/mediwish/notification/CustomerMessageViewsTest.java.md).

Ticket 39: the read-bound comment names 437 items (397 within the History bound plus up to 20 `ORDER_REVISED` notices, two channels each). No code change.

Ticket 35: the `CustomerMessages` javadoc says the 397-entry bound covers History-driven events only; refund notices add at most three intents per request.
