# `CancellationRules.java`

Source: [`src/main/java/bd/mediwish/order/CancellationRules.java`](../../../../../../../src/main/java/bd/mediwish/order/CancellationRules.java)

Ticket 38 cancellation eligibility as pure, package-private functions beside [`DispatchRules`](DispatchRules.java.md) (implementation plan D2–D4, section 5). The services read every input under the Order row lock and act on the answer; nothing here reads or writes.

- Progress rank `PLACED 0 < CONFIRMED 1 < READY_FOR_DELIVERY 2 < OUT_FOR_DELIVERY 3`; a cutoff's rank is that of its status.
- `PRE_DISPATCH` names Placed, Confirmed and Ready for delivery, the only statuses either rule cancels from.
- `selfService(status, cutoff)`: true only for a `PRE_DISPATCH` status ranked below the cutoff. An unknown status is never allowed.
- `option(status, cutoff)` (Ticket 43: now `option(status, cutoff, requested)`, see below): the customer view value `SELF_SERVICE`, `NONE` (Delivered, Returned, Cancelled) or `SUPPORT` (any other status, including Out for delivery and Delivery failed).
- `support(status, version, expected)`: staff support is `OK` from a `PRE_DISPATCH` status at the expected version, whatever the cutoff; everything else is `STALE` (`409`). This is exactly the `-> CANCELLED` set of `ck_order_status_changes_transition`, so no status check changed.

Covered by `CancellationRulesTest` and `CancellationIT`.

Ticket 43 (D3, D4, D9, D19): a Cancellation Request is recorded on an Order that is already out or failed; it never changes the status.

- `Option` gains `REQUESTED`, and `Reason` is new (`CUSTOMER_REQUEST`, `STORE_CAUSED`). `option(status, cutoff, requested)` replaces the two-argument form: `REQUESTED` only for `OUT_FOR_DELIVERY` or `FAILED_DELIVERY` with an open request (it replaces `SUPPORT`); the flag is ignored for every other status, so a Delivered or Returned Order still answers `NONE`.
- `request(status, version, expected, exists)`: `OK` only for Out or Failed at the expected version with no request yet; everything else is `STALE`.
- `note(status, version, expected, exists, count)`: `OK` only for Out or Failed at the expected version with a request and fewer than `MAX_NOTES` (20) notes; else `STALE`.
- `requestOpen(status, exists)`: a request exists and the Order is still Out or Failed.
- `requestOutcome(status)`: `null` while Out or Failed, `DELIVERED` or `RETURNED` once terminal; any other status is an invariant breach (`IllegalStateException`).

Covered by `CancellationRulesTest` and the `CancellationRequest*IT` classes.
