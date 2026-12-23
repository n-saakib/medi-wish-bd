# `AccountClosureConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureConcurrencyIT.java)

Account closure races, lost connections and failures at commit (Ticket 46 IT-46-03, Ticket 47 IT-47-05; tags `integration` plus `concurrency`, `recovery` or `regression`; 15 connections; `OutputCaptureExtension`). "Closure first" is forced by a gate holding the users row `FOR UPDATE` while the command waits in authentication; a checkout ahead of a waiting request is forced by a `FOR SHARE` holder; genuine races (`AccountClosureTestApi.race`) assert allowed outcome sets only. The completion races are in [`AccountClosureCompletionConcurrencyIT`](AccountClosureCompletionConcurrencyIT.java.md), the scheduled trigger and restarts in [`AccountClosureCompletionSweepIT`](AccountClosureCompletionSweepIT.java.md).

| Test | What it proves |
| --- | --- |
| `closureAndCheckout` | Request first refuses the checkout (`409`, nothing written); a checkout first is counted; a checkout that is ahead while the request waits for the User row (Order inserted by SQL) is counted and nothing is removed; a race allows `201` counted or `409` with nothing written |
| `closureAndOwnerCommands` | Profile, address, cart line and merge in both orders and as a race; a profile save and an address create at service level behind the gate fail with `AccountClosingException` and write nothing |
| `closureDoesNotBlockExistingWork` | A cancel and a refund request beside the request both answer `200` on a waiting account; on an account the request closes at once, a refund request stays in the B17 set and a cancel of the only Order always succeeds, with one completion |
| `recoveryAndTheRequestInBothOrders` | Recovery first: the old session is `401` and nothing is stored, a new one can request. Request first: recovery ends the sessions and keeps state, time, Order side and outbox; the new session reads and may cancel but cannot edit profile or cart |
| `twoRequestsHaveOneWinner` | Two requests at once: one `200`, one `409` with the winner's time on a waiting account; `409` or `401` and one audit row on an account with nothing open |
| `aFailureAtCommitRollsEverythingBack` | A failing `users` trigger at COMMIT: a waiting request and an immediate completion are `500 INTERNAL_ERROR` with nothing written or removed and no secret; in a pass only that account keeps everything, another completes, and one fixed `closure.sweep.failed error=<class>` line is logged; the same call then succeeds once |
| `aLostConnectionWritesNothingAndTheNextTrySucceeds` | In one application behind `DisconnectableTcpProxy`: a request cut during the lock wait is `500`, writes nothing and the retry succeeds once; a pass cut while waiting on a row removes nothing and the next pass completes the account |

Checkout, cart, cancel and refund services are package-private, so their rows use HTTP.
