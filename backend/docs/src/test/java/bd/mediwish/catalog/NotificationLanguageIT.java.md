# `NotificationLanguageIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationLanguageIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationLanguageIT.java)

Ticket 65 IT-65-02 (tags `integration`, `regression`; AC4; @cross-26-65, @cross-32-65, @cross-40-65). The application runs with `app.i18n.default-locale=bn`; the worker is driven by `NotificationTestApi.drain()` with `ControlledNotificationProviders`. 2 tests:

- **Customer messages.** An account Order placed, confirmed, made ready and picked up with `Accept-Language: bn`: the captured `ORDER_PLACED` SMS and email, `ORDER_CONFIRMED` email and `ORDER_OUT_FOR_DELIVERY` SMS and email (text and subject) equal `MessageFormat.format` of the root (English) bundle value. A guest Order with an email placed with `bn` sends the English `ORDER_PLACED` SMS, and the guest-password email requested with `bn` is the English subject and body.
- **Operator alert.** With default Bangla and one recipient, the `NOTIFICATIONS_OVERDUE` alert is the English subject and its first line is `Alert: NOTIFICATIONS_OVERDUE`.

No captured notification holds a character in U+0980 to U+09FF. Green today (the header is ignored); it guards the notification sites against reading the Bangla bundle once T4 adds it.

Ticket 65 T4 fix: the two Order cases (now one test) ran `notifications.drain()` right before asserting on the recorded provider calls, but `drain()` ends with `ControlledNotificationProviders.reset()`, so the recorder was always empty. They now call the private `deliverNow()`, two `NotificationTestApi.runOnce(t0())` passes that send what is due and keep the recorder (the pattern `CancellationIT` uses). `drain()` still runs first in `@BeforeEach`.
