# `AccountClosureCompletionRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionRegressionIT.java)

Ticket 47 IT-47-04 rows a to g (tags `integration`, `regression`; cross tags 11, 12, 26 and 52 with Ticket 47). The sweep is off in tests; `ClosureSweep.runOnce()` is called explicitly through `runClosurePass()`. A waiting account is built by requesting closure while an Order is open and then resolving that Order, because a request with nothing open completes at once.

- a: Orders with uncollected money, a pending refund review, an approved-but-unrecorded refund and a voided or failed collection keep the account `CLOSURE_REQUESTED` across three passes (the count agrees with `OpenOrderWork`), while a second Customer completes in the first pass; nothing is removed or audited, reads stay `200` and writes are `409 ACCOUNT_CLOSING` for both sessions.
- b: a failed, followed-up, pending or unknown notification delivery (set with `seedOutcome` after a drain) never blocks completion; the account completes, the retained evidence is byte-equal and the delivery state is unchanged.
- c and d: `ProfileService` and `AddressBookService` refuse a closed User with `AccountClosingException` (the closure service is package-private) and change nothing; an ACTIVE control User still saves.
- e: Ticket 46's guards (`cartMerge`, typed and saved checkout, profile edit) still answer `409` for a waiting account while a second account completes in the same pass.
- f: a retrying e-mail delivery created while closing ends `FAILED/NO_RECIPIENT` after completion with one provider call, shown to staff as `NO_CONTACT` and still listed.
- g: a closing account whose role became staff after the request is skipped (state, data and audit count unchanged, no `ACCOUNT_CLOSED` row) in two passes, while a Customer control completes.

Eleven tests; every refusal or "still waiting" assertion is paired with a completing control.

Test-run fix (2026-12-19): once a failure is followed up (Ticket 52) it leaves the open list, so the follow-up variant of b asserts `listed` is false; the retained follow-up is still shown on the message.
