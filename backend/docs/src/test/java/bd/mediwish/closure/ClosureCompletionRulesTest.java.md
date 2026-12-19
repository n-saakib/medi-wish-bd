# `ClosureCompletionRulesTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosureCompletionRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosureCompletionRulesTest.java)

Pure unit tests of `ClosureCompletionRules.decide(state, role, openCount)` (Ticket 47 U-B2, plan section 4.3 rows 2 to 6). The whole matrix of every `AccountState` x `UserRole` x count (0, 1, 2, 17) is compared with the check-order table: `CLOSED` is `ALREADY_CLOSED`, `ACTIVE` is `NOT_REQUESTED`, a closing non-Customer is `SKIPPED_NOT_CUSTOMER` whatever its count, and a closing Customer is `WAITING` with any open item and `COMPLETE` with none. Separate tests pin that only a closing Customer with a zero count completes and that the idempotent and skipped rows do not depend on the count. `NOT_FOUND` is not decided here; `AccountClosureCompletionTest` covers it. 5 tests.
