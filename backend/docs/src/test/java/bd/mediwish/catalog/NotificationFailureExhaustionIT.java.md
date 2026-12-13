# `NotificationFailureExhaustionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureExhaustionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureExhaustionIT.java)

Ticket 52 IT-52-02 (tags `integration`, `contract`; I1, AC2; C1, C9): a customer message exhausts its retries on real PostgreSQL and the business record is unchanged. Each row compares the Order-side fingerprint ([`NotificationTestApi`](NotificationTestApi.java.md)`.orderSide`) taken before the first pass with the one after the terminal state, a staff read, a follow-up and a restart. Ordered; 8 tests:

- **a, b, f, g (one Order).** Retries used up on a placed Order show the failure with Order and money unchanged; staff confirm it and the failure stays shown and listed; a later pass makes no call and changes no row; a follow-up keeps the same version, adds no History line and leaves the delivery unchanged.
- **c, d, e.** A rejected Order stays `CANCELLED` with its review; a dispatched Order keeps its snapshot and delivery view; a guest Order's failure is not shown to the guest and its access is unchanged.
- **h.** After a restart the projections, follow-ups and fingerprints are the same.
