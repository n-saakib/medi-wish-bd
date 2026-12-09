# `ManualReviewNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewNotificationIT.java)

Ticket 37 IT-37-07 (C10; AC3; tags `integration`, `contract`; `@cross-26-37`). The worker is off. Each case delivers the fixture's placement notices first, then rejects, then runs one `NotificationWorker.runOnce`, and asserts only `ORDER_REJECTED` deliveries.

- **a. Intent.** A rejection writes exactly one `ORDER_REJECTED` outbox row. `outbox_events` has no reason column, so the sent text's reason is read at send time from `order_reviews` (D9): between the reject and the worker pass the test updates that `order_reviews.reason` in SQL, and both messages carry the updated text. The SMS and the email are each sent once.
- **b. No other intent (OQ6).** None of the following changes any outbox row: an approval, a replayed approve, a stale reject, a reject after an approval, or an approve or reject of a plain Order.
- **c. Channels (OQ1).** The rejection notice uses the same channels as `ORDER_PLACED`:
  - An account with an email gets an SMS to the delivery mobile and an email to the account email.
  - An account without an email gets an SMS only.
  - A guest with a checkout email gets an SMS only. The checkout email is seeded by SQL into `orders.guest_email`.
  - A guest without an email gets an SMS only.
  - An account whose email is removed after the reject and before fan-out gets an SMS only.
- **d. Content (OQ3).** The SMS text and the email body are exactly "Medi Wish: your order {TN} was not approved and has been cancelled. Reason: {reason}". The email subject is exactly "Your Medi Wish order {TN} was not approved". The reason is shown stripped and verbatim, keeping an apostrophe, `{0}` and a line feed. A Bangla reason is kept verbatim too. No message contains the staff username, the password or "refund".
- **e. Uniqueness.** A second reject gets `409 STALE_UPDATE`. A second `ORDER_REJECTED` outbox row violates `uk_outbox_events_order` (`23505`). The Order has one notice.
