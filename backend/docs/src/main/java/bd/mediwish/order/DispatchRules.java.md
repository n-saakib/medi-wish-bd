# `DispatchRules.java`

Source: [`src/main/java/bd/mediwish/order/DispatchRules.java`](../../../../../../../src/main/java/bd/mediwish/order/DispatchRules.java)

Ticket 40 dispatch rules as pure, package-private functions (implementation plan D5, D7, D11, D12). The services read every input under the Order row lock and act on the answer; nothing here reads or writes.

- `eligible(role, accountState)`: only an `ACTIVE` User whose one role is exactly `DELIVERY_PERSON` can be assigned or pick up (OD1, OD11). Moderator and Admin are not eligible even though the role hierarchy lets them call the delivery routes.
- `ready(...)`: `OK` only for a `CONFIRMED` Order at the expected version with an eligible target; everything else is `STALE` (`409`).
- `reassign(...)`: `OK` only for a `READY_FOR_DELIVERY` Order at the expected version with an eligible target other than the current assignee.
- `pickup(...)`: D12 order. Visibility first (the caller is the assignee, is eligible and the Order is Ready or Out), otherwise `NOT_FOUND` whatever the version; then version and status (`STALE`, so a replay after Out is `409`); then the review gate `ReviewState.permitsDispatch()` for the locked contents revision (`STALE`).
- `pickupAllowed(status, review)`: the delivery projection's flag; only while Ready and permitted.

No command leads back to `CONFIRMED`. Covered by `DispatchRulesTest` and the `Dispatch*IT` classes.

Ticket 41 (D6, D7, D23) adds `FAILED_DELIVERY`, `DELIVERED`, `RETURNED` and the assigned set {Ready, Out, Failed, Delivered, Returned}:

- `outcome(isAssignee, actorEligible, status, version, expected)`: visibility first (assignee, eligible, status in the assigned set) else `NOT_FOUND`; then version and status `OUT_FOR_DELIVERY` else `STALE`.
- `staffFailed(status, version, expected)`: `OK` only for an Out Order at the expected version (OD3).
- `fromFailed(status, version, expected)`: retry only (Ticket 43: `returned` has its own rule); `OK` only for a Failed Order at the expected version.

The assignee's (staff failed) and target's (retry) eligibility is not a rule parameter: `StaffOrderService` reads that `users` row only after the rule passes, so a stale request never waits on it, and refuses an eligible assignee or an ineligible target there (deviation from plan C3's four-parameter signatures, implementation review round 1).

Delivered and Returned are terminal: no rule leaves them.

Ticket 43 (D7): `returned(status, version, expected, requested)` is the staff Returned rule. `OK` for a Failed Order at the expected version (as `fromFailed`), and for an Out Order at the expected version only when a Cancellation Request exists; everything else is `STALE`. `fromFailed` stays the retry rule. The assignee's `outcome` and `staffFailed` rules take no request, so Delivered and failed are unchanged (AC4). Covered by `DispatchRulesTest`.
