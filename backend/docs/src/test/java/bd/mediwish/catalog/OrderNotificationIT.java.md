# `OrderNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationIT.java)

Ticket 26 IT-26-01, IT-26-03, IT-26-04 and IT-26-06 (tags `integration`, `contract`; methods also `security`, `recovery` or `regression`) on real PostgreSQL with the controlled providers. 8 tests:

- A guest Order reads `QUEUED`, then one English SMS without the password is `SENT` to the delivery mobile; an equal second Order has its own dedupe key. Admin and Moderator read the same body, a lower-case Tracking Number matches, an unknown one is `404` and a malformed one `400`, neither echoing it.
- An account Order with an unverified email sends SMS and email with distinct keys; one without an email sends SMS only.
- The email goes to the address current at send time and the SMS to the Order mobile; an email removed after fan-out fails as `NO_RECIPIENT` without a second call.
- The real `capture` adapter, in a second process, writes one complete JSON file per send without the password.
- A table of provider scripts (retry then accept, a throwing adapter then accept, five unavailable, five unknown, rejected), each on an account Order with an email: outcome and next attempt time after every attempt (30 s, then four times longer), one key, no call a day later, the email sent once, no body says delivered, the Order and its History unchanged, the next Order sent and both probes `UP`.
- A due time survives a restart, neither early nor lost, and staff read the same messages before and after.
- A checkout rolled back at commit, a refused placement and a replay add no intent and cause no send.
- Captured output (with a positive control), tables and status bodies hold no password, binding, contact or message text.

One application per class; each test resets the providers and drains open work afterwards. Who may call the status route is in [`RouteAccessIT`](RouteAccessIT.java.md), its request shapes in [`NotificationStatusControllerTest`](../notification/NotificationStatusControllerTest.java.md), and which outcome ends which state in [`DeliveryPolicyTest`](../notification/DeliveryPolicyTest.java.md).
