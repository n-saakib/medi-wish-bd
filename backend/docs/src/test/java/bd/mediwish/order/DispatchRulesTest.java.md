# `DispatchRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/DispatchRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DispatchRulesTest.java)

Ticket 40 unit tests for [`DispatchRules`](../../../../../main/java/bd/mediwish/order/DispatchRules.java.md): eligibility over every role and account state; ready and reassign refusals (wrong version either way, wrong status, ineligible or same target) are all `STALE`; pickup checks visibility (not the assignee, ineligible, status outside Ready/Out) before version, status and the review gate, so a non-assignee at a wrong version is `NOT_FOUND` and a replay after Out is `STALE`; `pickupAllowed` only while Ready and permitted.

Ticket 41 (U-B1): the assigned set, `outcome` in D6 order (visibility before version), `staffFailed` (Out only) and `fromFailed` (Failed only) at the expected version over every status (eligibility is covered by `StaffOrderServiceTest`), and that no rule leaves Delivered or Returned.

Ticket 43 U-B2: `returned` is `OK` from Failed and from Out only with a request, `STALE` otherwise and for the terminal statuses; the assignee's `outcome` rule takes no request (that case pins only the signature; behaviour is pinned by `DeliveryOrderServiceTest` and IT-43-02).
