# `NotificationFailureConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureConcurrencyIT.java)

Ticket 52 IT-52-05 (tags `integration`, `concurrency`; AC1, AC2; C3, C4, C9), latches only, no sleeps; follow-up races are IT-52-09. 5 tests:

- **a.** Reads during two processes' resends are valid projections and never listed.
- **b.** A held send reads `PENDING` at attempt 1, then `SENT` after the release.
- **c.** An uncertain send is listed; once a late Accepted lands it reads `SENT` and leaves the list.
- **d.** The worker records a result while the Order row is locked; confirm bumps the version once.
- **e.** A Moderator demoted during list reads is refused from the next request on.
