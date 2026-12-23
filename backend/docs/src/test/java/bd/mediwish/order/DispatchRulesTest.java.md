# `DispatchRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/DispatchRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DispatchRulesTest.java)

Ticket 40 and 41 unit tests for [`DispatchRules`](../../../../../main/java/bd/mediwish/order/DispatchRules.java.md):

- Eligibility over every role and account state.
- `ready`, `reassign`, staff failure and retry are each `OK` from one status at the expected version with an eligible target, over every status and version 8 to 10; nothing else leaves Delivered, Returned or Cancelled.
- `returned` is `OK` from Failed, and from Out only with a Cancellation Request (Ticket 43).
- `pickup` checks visibility (assignee, eligibility, status Ready or Out) before version, status and the review gate, so a non-assignee at a wrong version is `NOT_FOUND` and a replay after Out is `STALE`; `pickupAllowed` only while Ready and permitted.
- The assignee's `outcome` checks visibility before version over every status.

6 tests.
