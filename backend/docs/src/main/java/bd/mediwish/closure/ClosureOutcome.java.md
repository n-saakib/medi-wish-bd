# `ClosureOutcome.java`

Source: [`src/main/java/bd/mediwish/closure/ClosureOutcome.java`](../../../../../../../src/main/java/bd/mediwish/closure/ClosureOutcome.java)

Package-private enum of what one completion attempt found. Only `COMPLETE` wrote anything.

| Constant | Meaning |
| --- | --- |
| `NOT_FOUND` | No `users` row. |
| `ALREADY_CLOSED` | State `CLOSED`: an idempotent replay. |
| `NOT_REQUESTED` | State `ACTIVE`: closure was never requested. |
| `SKIPPED_NOT_CUSTOMER` | A closing account that is no longer a Customer (a role change after the request); left as it is. |
| `WAITING` | Unfinished Order work remains. |
| `COMPLETE` | The removal plan ran and the account is `CLOSED`. |

Produced by `ClosureCompletionRules.decide` (all but `NOT_FOUND`) and `AccountClosureCompletion.complete`; `ClosureSweep` counts `COMPLETE`, `WAITING` and `SKIPPED_NOT_CUSTOMER`.
