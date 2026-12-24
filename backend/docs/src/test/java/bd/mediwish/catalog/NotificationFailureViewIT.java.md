# `NotificationFailureViewIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureViewIT.java)

Ticket 52 IT-52-01, IT-52-02, IT-52-03 and the list count of IT-52-07 (tags `integration`, `contract`; the paging test also `performance`, the secrets test `security`), with output capture: what staff read on `GET /api/staff/orders/{orderId}/customer-messages` and `?messages=FAILED`, and that a failed customer message changes nothing else. 7 tests:

- **Paging** (runs first, on the fresh schema, because it asserts absolute counts): 20 per page by `placed_at` desc then id desc, with one tie; both roles equal; the list costs the same number of statements for 1 item, page 0 and the last page, and not more past the end; an invalid parameter is `400` without echoing it.
- **State table**, each row its own Order: sent (SMS and email), retrying (no next-attempt time), refused, interrupted, not yet processed, no event (exactly `{"items":[],"totalItems":0}`) and an unsupported event type (the type check widened and restored). Each has its staff status, reason and list membership; Admin and Moderator bodies are byte-identical and reads change no table. Unknown, malformed and upper-case Order ids answer as the Order detail `404`. That every stored state and outcome maps to one status and reason is in [`CustomerMessageViewsTest`](../notification/CustomerMessageViewsTest.java.md).
- Items sort by time, event time, SMS first; events pass through.
- Repeated events are numbered per type and channel; the Delivered, Returned and guest Orders of Ticket 41 pass through.
- **One journey** on a placed Order: retries used up show `RETRIES_USED` with Order, History, money and version unchanged; staff confirm it; a later pass sends nothing; a follow-up keeps the Order and delivery rows.
- **A failed message leaves the Order as it was**, before and after the follow-up: a rejected Order with its review, a dispatched Order (`UNCERTAIN`) with its revision, time, assignment and delivery item, and a guest Order whose guest view carries no failure words. The three are reported apart.
- **Secrets**: bodies (the failed list too), and captured logs, carry no message text, subject, contact, Customer username, dedupe key, password or note; `?include=payload` reads the same body.

Who may call these routes, and their other methods and path shapes, are in [`RouteAccessIT`](RouteAccessIT.java.md); that a role change takes effect at once is in [`StaffRoleIT`](../auth/StaffRoleIT.java.md). The follow-up command and the restart case are in [`NotificationFailureFollowUpIT`](NotificationFailureFollowUpIT.java.md).
