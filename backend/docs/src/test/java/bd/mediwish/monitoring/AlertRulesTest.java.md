# `AlertRulesTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertRulesTest.java)

`AlertRules` (Ticket 53 U-53-01) at explicit instants: the worker state and stall alert at `worker-stall-after` from the last pass, or from the start when it never ran, and never for a disabled worker. Overdue uses the oldest of the three stages; any recent exhausted delivery fires; server errors fire at the threshold increase after a baseline check. A failed signal read adds `DATABASE_UNAVAILABLE` and keeps the backlog alerts; a good read clears what no longer holds. Security alert rows are deferred to Ticket 63.
