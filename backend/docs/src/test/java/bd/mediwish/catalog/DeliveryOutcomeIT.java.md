# `DeliveryOutcomeIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeIT.java)

Ticket 41 IT-41-01 (tags `integration`, `contract`; AC1–AC3): rows a–k.

- **a Delivered / b Failed:** the assignee's command answers the item at version + 1; one status row with the assignee as actor and the stripped note (failed only); assignee, assignments, dispatched snapshot and money unchanged; staff history shows the note.
- **c Retry / d Returned:** staff retry to the same person (no assignment row) or another (one row; the old assignee gets `404`, the new one sees `previousAttempt`); staff History stays in Order-version order when the retry row is stamped an hour before the failure; Admin and Moderator record Returned.
- **e Wrong status / f Terminal / g Stale:** every outcome, Ticket 40 and Ticket 37 command on the wrong status, a Delivered or Returned Order, or one version below is `409` with nothing written (`refused`); assignee pickup on terminal Orders is `404`.
- **h Customer views:** history, detail, guest tracking and staff guest search show the new statuses with no note or assignee.
- **i Staff queue:** the `FAILED_DELIVERY` filter lists a Failed Order until retried; the other outcome statuses are not filters.
- **j Staff failed (OD3) / k Retry target:** only for an ineligible assignee; every ineligible or unknown target is `409`.

Ticket 42 (W17): a delivered Order also shows `collected` `"0.00"`.

Ticket 43 (test-first): the queue item key pin has nine keys with `cancellationRequested` after `status`.
