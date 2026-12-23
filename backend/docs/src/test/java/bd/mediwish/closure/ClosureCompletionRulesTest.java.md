# `ClosureCompletionRulesTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosureCompletionRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosureCompletionRulesTest.java)

The completion rule `ClosureCompletionRules.decide` (Ticket 47 U-B2) as a literal table of state, role and open count. Only a closing Customer with no open item completes; with one it waits; a closing staff account is skipped; active and closed accounts answer `NOT_REQUESTED` and `ALREADY_CLOSED` whatever the count. `NOT_FOUND` is covered by `AccountClosureCompletionTest`.
