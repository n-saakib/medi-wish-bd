# `AccountClosurePerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosurePerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosurePerformanceIT.java)

Account closure statement counts (Ticket 46 IT-46-06 a, Ticket 47 IT-47-07 a and b; tags `integration`, `performance`; no SLA, Ticket 59 owns load). Counts come from Hibernate statistics and the totals are printed for the record.

| Test | What it proves |
| --- | --- |
| `statementsDoNotGrowWithTheNumberOfOrders` | Progress (0, 1, 5, 50 Orders) and the waiting request (1, 5, 50) cost the same statements, and progress costs exactly one more than the read refused for a Moderator (the one open-work count); immediate completion and a one-account pass cost the same for 0, 5 and 50 retained Orders, for the accounts that waited with 1, 5 and 50 Orders once cancelled, and for 1 saved address against 3 |
| `aSinglePassCompletesEveryWaitingAccountAtAConstantCostEach` | One pass over 1, 10 and 250 waiting accounts (more than one page) completes all of them at a constant number of statements each, with at most one statement per extra page |

The fixture accounts of the second test are inserted by SQL: a completion reads only those rows. Before each measured pass the waiting accounts of the schema must be exactly the fixture accounts, so each test leaves none waiting.
