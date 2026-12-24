# `AccountClosureCompletionConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionConcurrencyIT.java)

Ticket 47 IT-47-05 completion races (tags `integration`, `concurrency`; 15 connections; cross tags 03, 11, 12, 35, 36, 38). The sweep is off (`TestDatabase`), so every pass is an explicit `runClosurePass()`. An ordering that must hold is forced by a gate on the `users` row plus `ConcurrentDiscountIT.awaitBlocked` (`completionFirst`: the pass queues first, the command behind it); a genuine race asserts allowed outcome sets only. A waiting account is `AccountClosureTestApi.waiting()` (closing by SQL, two addresses, a cart with a merge, two sessions). Request races, lost connections and failures at commit are in [`AccountClosureConcurrencyIT`](AccountClosureConcurrencyIT.java.md).

| Test | What it proves |
| --- | --- |
| `twoPassesCompleteOnce` | Two passes at once complete the account once: one audit row, a later pass changes nothing |
| `aPassAndACommandOnTheLastItem` | A pass racing the void of the only collection (`CLOSED` then a late correction, or void first and K waits with all data until the collection is recorded again) and racing the record of the last Refund (closed once, in that pass or the next) |
| `noSessionOutlivesTheCompletion` | Refresh before, behind and racing the completion leaves no working token or cookie; a sign-in queued behind the completion is `401 AUTHENTICATION_FAILED` |
| `completionAndRecovery` | Former staff: recovery before the pass leaves the unusable password mark; recovery queued behind the pass is `RECOVERY_CODE_INVALID`; the username survives, no session |
| `completionAndOwnerRequests` | Profile, address, cart and checkout commands queued behind the pass are `401` or `409` and write nothing; profile save and address create at service level are refused; after a completion, profile update and address create, update and delete at service level are refused with nothing written; reads racing the pass return all or none of the data |

Row o (E1 on a `CLOSED` account) is the unit test `AccountClosureServiceTest`. The cart and checkout guards are the same `ACTIVE`-only check as the profile and address ones and are package-private.
