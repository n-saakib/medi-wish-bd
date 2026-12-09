# `DispatchRules.java`

Source: [`src/main/java/bd/mediwish/order/DispatchRules.java`](../../../../../../../src/main/java/bd/mediwish/order/DispatchRules.java)

Ticket 40 dispatch rules as pure, package-private functions (implementation plan D5, D7, D11, D12). The services read every input under the Order row lock and act on the answer; nothing here reads or writes.

- `eligible(role, accountState)`: only an `ACTIVE` User whose one role is exactly `DELIVERY_PERSON` can be assigned or pick up (OD1, OD11). Moderator and Admin are not eligible even though the role hierarchy lets them call the delivery routes.
- `ready(...)`: `OK` only for a `CONFIRMED` Order at the expected version with an eligible target; everything else is `STALE` (`409`).
- `reassign(...)`: `OK` only for a `READY_FOR_DELIVERY` Order at the expected version with an eligible target other than the current assignee.
- `pickup(...)`: D12 order. Visibility first (the caller is the assignee, is eligible and the Order is Ready or Out), otherwise `NOT_FOUND` whatever the version; then version and status (`STALE`, so a replay after Out is `409`); then the review gate `ReviewState.permitsDispatch()` for the locked contents revision (`STALE`).
- `pickupAllowed(status, review)`: the delivery projection's flag; only while Ready and permitted.

No command leads back to `CONFIRMED`. Covered by `DispatchRulesTest` and the `Dispatch*IT` classes.
