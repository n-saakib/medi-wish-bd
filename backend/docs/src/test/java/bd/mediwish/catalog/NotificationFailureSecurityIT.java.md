# `NotificationFailureSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureSecurityIT.java)

Ticket 52 IT-52-03 (tags `integration`, `security`; AC1, AC3; C11, C13, C16), with output capture: the denied paths of both reads (per-Order customer messages and `?messages=FAILED`), and what bodies and logs never carry. Every refusal is paired with an accepted read by the right actor; the follow-up matrix is IT-52-09. 7 tests:

- no, signed-out or revoked session → `401`; Customer and DeliveryPerson → `403`; a Moderator demoted after sign-in is refused at the next request;
- unknown, malformed and odd Order ids answer as the detail `404`, or the firewall `400`; a query string on the per-Order read is ignored;
- invalid failed-list parameters → `400 INVALID_REQUEST` with nothing echoed; methods other than `GET` on `customer-messages` are refused and write nothing;
- bodies and captured logs carry no message text, subject, contact, dedupe key or secret.
