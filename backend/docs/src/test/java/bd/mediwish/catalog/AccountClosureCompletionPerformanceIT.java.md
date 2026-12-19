# `AccountClosureCompletionPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionPerformanceIT.java)

Ticket 47 IT-47-07 (tags `integration`, `performance`; no SLA, Ticket 59 owns load): Hibernate prepared-statement counts of completion, printed as `Ticket 47 IT-47-07 ...` and recorded in T7.

- a: E1 on the immediate branch and a one-account `ClosureSweep.runOnce()` pass cost the same statements for a Customer with 0, 5 and 50 retained (cancelled) Orders and three addresses, and for one address against three at 0 Orders, after a warm-up: one open-work count, no per-Order or per-address statement.
- b: one pass over N = 1, 10 and 250 waiting accounts (250 is above the page size of 100) completes every account in that single pass. Before each measured pass the test asserts the schema's waiting accounts are exactly the fixture accounts. The per-account cost is the difference of two passes over the difference of N (1 and 10 both fit one page); the candidate-query cost of the two extra pages is the remainder of the 10-to-250 difference and must be exactly one statement per extra page, or none when the query is not a Hibernate-prepared statement (a counted page size below 100 folds into the per-account cost and cannot be told apart here). Fixture accounts are inserted by SQL with an address, its change row and an attempt counter.
- c: E1 and E2 for a waiting account keep the Ticket 46 payload (three keys in order; E2 byte for byte the E1 text).

Every test starts with a pass that clears strays, because JUnit method order is not fixed.
