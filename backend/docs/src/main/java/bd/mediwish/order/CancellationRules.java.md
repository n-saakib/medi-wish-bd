# `CancellationRules.java`

Source: [`src/main/java/bd/mediwish/order/CancellationRules.java`](../../../../../../../src/main/java/bd/mediwish/order/CancellationRules.java)

Ticket 38 cancellation eligibility as pure, package-private functions beside [`DispatchRules`](DispatchRules.java.md) (implementation plan D2–D4, section 5). The services read every input under the Order row lock and act on the answer; nothing here reads or writes.

- Progress rank `PLACED 0 < CONFIRMED 1 < READY_FOR_DELIVERY 2 < OUT_FOR_DELIVERY 3`; a cutoff's rank is that of its status.
- `selfService(status, cutoff)`: true only for Placed, Confirmed or Ready for delivery ranked below the cutoff. An unknown status is never allowed.
- `option(status, cutoff)`: the customer view value `SELF_SERVICE`, `NONE` (Delivered, Returned, Cancelled) or `SUPPORT` (any other status, including Out for delivery and Delivery failed).
- `support(status, version, expected)`: staff support is `OK` from Placed, Confirmed or Ready for delivery at the expected version, whatever the cutoff; everything else is `STALE` (`409`). This is exactly the `-> CANCELLED` set of `ck_order_status_changes_transition`, so no status check changed.

Covered by `CancellationRulesTest` and `CancellationIT`.
