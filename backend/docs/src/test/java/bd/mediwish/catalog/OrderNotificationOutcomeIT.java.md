# `OrderNotificationOutcomeIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationOutcomeIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationOutcomeIT.java)

Ticket 26 IT-26-04 (tags `integration`, `recovery`): persisted outcome classes, backoff and exhaustion on PostgreSQL. Every due time comes from `NotificationProperties` and the public `DeliveryPolicy` constants, never from hard-coded defaults; units own the classification table.

- Parameterized script rows driven with `driveToTerminal`: retry then accept → `SENT`; five unavailable → `FAILED/PROVIDER_UNAVAILABLE`; five unknown → `UNKNOWN/PROVIDER_UNKNOWN`; the last outcome decides at exhaustion; `REJECT` → `FAILED/REJECTED` at once.
- A second identical Order gets its own dedupe key.
- A due time survives a restart: neither early nor lost.
- A throwing adapter is an unknown outcome with backoff; the other channel still sends.
