# `ClosureCompletionRules.java`

Source: [`src/main/java/bd/mediwish/closure/ClosureCompletionRules.java`](../../../../../../../src/main/java/bd/mediwish/closure/ClosureCompletionRules.java)

Pure completion predicate (Ticket 47, plan section 4.3, rows 2 to 6). `decide(state, role, openCount)` answers in this order: `CLOSED` -> `ALREADY_CLOSED`; `ACTIVE` -> `NOT_REQUESTED`; role other than `CUSTOMER` -> `SKIPPED_NOT_CUSTOMER` (a closing account whose role was changed is left alone); `openCount > 0` -> `WAITING`; otherwise `COMPLETE`. It reads nothing and writes nothing, so `AccountClosureCompletion` can call it with a count of `0` to learn whether the Order count matters at all. Covered by `ClosureCompletionRulesTest` over every state, role and count.
