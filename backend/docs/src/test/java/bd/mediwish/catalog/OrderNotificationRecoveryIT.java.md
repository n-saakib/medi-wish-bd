# `OrderNotificationRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderNotificationRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderNotificationRecoveryIT.java)

Ticket 26 IT-26-02 (tags `integration`, `recovery`): committed intent survives a crash at each step. 4 tests:

- **a** Orders committed before a restart are sent once by the real scheduler (`worker-enabled=true`);
- **b** a send held across a restart stays `SENDING` while its claim holds, is recovered after the lease as `PENDING/INTERRUPTED` at one backoff, and is resent once with the same key; the held pass is joined in `finally` after `release()`;
- **c** a result lost after provider receipt is resent with the same key;
- **d** a fan-out that fails at commit leaves the event `QUEUED` and is redone once, without duplicate rows.
